import "cookie-session";

declare global {
  namespace CookieSessionInterfaces {
    interface CookieSessionObject {
      token?: string;
      address?: string;
      wallets?: string[];
      hasFullReadAccess?: boolean;
      hasFullWriteAccess?: boolean;
      expiresAt?: string;
      audienceChecked?: boolean;
    }
  }
}

export {};
