import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import { Request } from "express";
import { NO_WALLET_VIEWER } from "../common/constants";

export type Permissions = {
  hasFullReadAccess: boolean;
  hasFullWriteAccess: boolean;
};

// A user signed in to the explorer with SIWE. The token is the session's permissions API token.
export type SessionUser = {
  type: "session";
  address: string;
  wallets: string[];
  token: string;
};

// An M2M app calling a BFF route with its API key, with the permissions AuthMiddleware fetched for the key.
// It has no wallets, so it gets the placeholders of a signed-in user without wallets: the controllers' filters
// then show it public data only, unless it has full read access.
export type M2mAppUser = Permissions & {
  type: "m2mApp";
  address: typeof NO_WALLET_VIEWER;
  wallets: [];
};

export type UserParam = SessionUser | M2mAppUser | null;

/* istanbul ignore next */
export const User = createParamDecorator<any, any, UserParam>((data: unknown, ctx: ExecutionContext) => {
  return userFactory(ctx);
});

export function userFactory(ctx: ExecutionContext): UserParam {
  const request: Request = ctx.switchToHttp().getRequest();
  // AuthMiddleware authenticates a request by its API key ahead of the session cookie, so this does too.
  if (request.identity?.type === "m2mApp") {
    const { hasFullReadAccess, hasFullWriteAccess } = request.identity;
    return { type: "m2mApp", address: NO_WALLET_VIEWER, wallets: [], hasFullReadAccess, hasFullWriteAccess };
  }

  if (!request.session || !request.session.address || !request.session.token) {
    return null;
  }

  return {
    type: "session",
    address: request.session.address,
    wallets: request.session.wallets ?? [request.session.address],
    token: request.session.token,
  };
}
