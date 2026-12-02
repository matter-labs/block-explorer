import type { Permissions, UserParam } from "./user/user.decorator";

declare global {
  namespace Express {
    interface Request {
      // Set by AuthMiddleware in Prividium mode for Etherscan API (/api) requests and for BFF requests made with an
      // M2M app API key. The type says whether the caller is a user (session cookie or bearer token) or an M2M app.
      identity?: Permissions & { type: NonNullable<UserParam>["type"] };
    }
  }
}

export {};
