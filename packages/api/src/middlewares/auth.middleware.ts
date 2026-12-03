import {
  Injectable,
  NestMiddleware,
  UnauthorizedException,
  ForbiddenException,
  BadGatewayException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Request, Response, NextFunction } from "express";
import { parseReqPathname } from "../common/utils";
import { AddUserRolesPipe, parseUserProfile } from "../api/pipes/addUserRoles.pipe";
import { ExplorerSessionVerifier } from "../auth/explorerSession";
import { PrividiumApiError } from "../errors/prividiumApiError";
const UNPROTECTED_ROUTES = new Set(["/auth/login", "/auth/logout", "/health", "/ready"]);
// Reflects the cookie only, so it keeps answering while the permissions API is down.
const SESSION_INTROSPECTION_ROUTE = "/auth/me";

function throwUpstreamError(): never {
  throw new BadGatewayException("Auth service unavailable");
}

const API_ROUTES_ROOT_PATH = "/api";
// BFF routes are open to M2M app API keys by default. These act on the explorer session itself (/auth manages it,
// the RPC proxy forwards its token), so they stay session-only. Add any new route that reads req.session here.
const SESSION_ONLY_ROUTES_ROOT_PATHS = ["/auth", "/rpc"];
// Keeps a slow permissions API from holding requests open until fetch's own 5 minute limit.
const PERMISSIONS_API_TIMEOUT_MS = 10_000;

// Express routes case-insensitively, so `/API/...` hits the `/api/...` handler — classify it the same way.
const isUnderRootPath = (pathname: string, rootPath: string): boolean => {
  const normalized = pathname.toLowerCase();
  return normalized === rootPath || normalized.startsWith(`${rootPath}/`);
};

export const isApiRoutePathname = (pathname: string): boolean => isUnderRootPath(pathname, API_ROUTES_ROOT_PATH);

const isApiKey = (key: unknown): key is string => typeof key === "string" && key !== "";

@Injectable()
export class AuthMiddleware implements NestMiddleware {
  constructor(private configService: ConfigService, private explorerSessions: ExplorerSessionVerifier) {}

  public async use(req: Request, _res: Response, next: NextFunction) {
    const pathname = parseReqPathname(req);

    if (UNPROTECTED_ROUTES.has(pathname)) {
      next();
      return;
    }

    if (isApiRoutePathname(pathname)) {
      const { type, hasFullReadAccess, hasFullWriteAccess } = await this.authenticateApiRequest(req, pathname);
      if (!hasFullReadAccess) {
        // Only users/m2m apps with full read access can use the API for now
        throw new ForbiddenException({ message: "Forbidden request" });
      }
      // Read access is enough here. Handlers marked with @RequiresFullWriteAccess() also need write access,
      // which FullWriteAccessGuard checks against req.identity after routing.
      req.identity = { type, hasFullReadAccess, hasFullWriteAccess };
      next();
      return;
    }

    const apiKey = req.headers["x-api-key"];
    if (isApiKey(apiKey) && !SESSION_ONLY_ROUTES_ROOT_PATHS.some((root) => isUnderRootPath(pathname, root))) {
      req.identity = await this.fetchM2mAppPermissions(apiKey, req.ip);
      next();
      return;
    }

    await this.assertSession(req, pathname);
    next();
  }

  // API clients authenticate with a bearer token or an m2m app API key, the explorer app with its session cookie.
  // Etherscan-compatible tools (hardhat verify, forge verify-contract) send the m2m app API key as the apikey
  // parameter, in the query or in the form body.
  private async authenticateApiRequest(req: Request, pathname: string) {
    const token = req.headers.authorization?.split(" ")[1];
    const apiKey = [req.headers["x-api-key"], req.query?.apikey, req.body?.apikey].find(isApiKey);
    if (token) {
      const addUserRolesPipe = new AddUserRolesPipe(this.configService);
      const user = await addUserRolesPipe.transform({ type: "session", address: "", wallets: [], token });
      await this.assertExplorerSession(token);
      return user;
    }
    if (apiKey) {
      return this.fetchM2mAppPermissions(apiKey, req.ip);
    }
    if (req.session?.token) {
      await this.assertSession(req, pathname);
      return this.fetchSessionUserPermissions(req);
    }
    throw new UnauthorizedException({ message: "Unauthorized request" });
  }

  // The permissions are read live, as for the explorer app's own routes, so role and wallet changes apply right away.
  private async fetchSessionUserPermissions(req: Request) {
    const addUserRolesPipe = new AddUserRolesPipe(this.configService);
    try {
      return await addUserRolesPipe.transform({
        type: "session",
        address: req.session.address,
        wallets: req.session.wallets,
        token: req.session.token,
      });
    } catch (error) {
      if (error instanceof PrividiumApiError) {
        req.session = null;
      }
      throw error;
    }
  }

  private async assertSession(req: Request, pathname: string) {
    if (!req.session.address || !req.session.token || !req.session.wallets) {
      req.session = null;
      throw new UnauthorizedException({ message: "Unauthorized request" });
    }

    if (!req.session.expiresAt || new Date(req.session.expiresAt) < new Date()) {
      req.session = null;
      throw new PrividiumApiError({ message: "Session expired" }, 401);
    }

    // Verify legacy cookies that lack the audience marker now set at login.
    if (pathname !== SESSION_INTROSPECTION_ROUTE && req.session.audienceChecked !== true) {
      try {
        await this.assertExplorerSession(req.session.token);
        req.session.audienceChecked = true;
      } catch (error) {
        if (error instanceof PrividiumApiError) {
          req.session = null;
          throw new PrividiumApiError({ message: error.message }, 401);
        }
        throw error;
      }
    }

    // Update a value in the session to reset the expiration time.
    // Note: this is a cookie-session limitation, we can't send 'Set-Cookie'
    // headers without modifying the session object.
    req.session._nowInMinutes = Math.floor(Date.now() / 1000 / 60);
  }

  private async assertExplorerSession(token: string) {
    try {
      await this.explorerSessions.verify(this.configService.get("prividium.permissionsApiUrl"), token);
    } catch (error) {
      if (error instanceof PrividiumApiError) {
        throw error;
      }
      throwUpstreamError();
    }
  }

  // M2M apps use an API key, which the permissions API only accepts from the app's whitelisted IPs,
  // so the client's IP is forwarded.
  private async fetchM2mAppPermissions(apiKey: string, clientIp?: string) {
    const response = await fetch(
      new URL("/api/m2m-app-queries/me", this.configService.get("prividium.permissionsApiUrl")),
      {
        headers: { "x-api-key": apiKey, ...(clientIp && { "X-Forwarded-For": clientIp }) },
        signal: AbortSignal.timeout(PERMISSIONS_API_TIMEOUT_MS),
      }
    ).catch(throwUpstreamError);
    if (response.status === 401) {
      throw new PrividiumApiError("Authentication failed", 401);
    }
    if (response.status !== 200) {
      throwUpstreamError();
    }
    try {
      return { type: "m2mApp" as const, ...parseUserProfile(await response.json()) };
    } catch {
      return throwUpstreamError();
    }
  }
}
