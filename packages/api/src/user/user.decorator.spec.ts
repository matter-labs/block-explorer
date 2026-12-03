import { ExecutionContext } from "@nestjs/common";
import { mock } from "jest-mock-extended";
import { Request } from "express";
import { userFactory } from "./user.decorator";
import { NO_WALLET_VIEWER } from "../common/constants";

describe("User Decorator", () => {
  let mockExecutionContext: ExecutionContext;
  let mockRequest: Request;

  beforeEach(() => {
    mockRequest = mock<Request>();
    // A deep mock answers every property, while AuthMiddleware sets this only on some requests.
    mockRequest.identity = undefined;
    mockExecutionContext = mock<ExecutionContext>({
      switchToHttp: jest.fn().mockReturnValue({
        getRequest: jest.fn().mockReturnValue(mockRequest),
      }),
    });
  });

  it("returns user object with address when request session has address and token", () => {
    mockRequest.session = {
      address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      wallets: ["0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", "0xc0ffee254729296a45a3885639AC7E10F9d54979"],
      token: "jwt-token",
    };
    const result = userFactory(mockExecutionContext);
    expect(result).toEqual({
      type: "session",
      address: mockRequest.session.address,
      wallets: mockRequest.session.wallets,
      token: "jwt-token",
    });
  });

  it("defaults wallets to the session address when session has no wallets", () => {
    mockRequest.session = {
      address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      token: "jwt-token",
    };
    const result = userFactory(mockExecutionContext);
    expect(result.wallets).toEqual([mockRequest.session.address]);
  });

  it("returns null when request session has no address", () => {
    mockRequest.session = {
      token: "jwt-token",
    };
    const result = userFactory(mockExecutionContext);
    expect(result).toBeNull();
  });

  it("returns null when request session has no token", () => {
    mockRequest.session = {
      address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    };
    const result = userFactory(mockExecutionContext);
    expect(result).toBeNull();
  });

  it("returns a wallet-less user carrying the m2m app permissions for an m2m app request", () => {
    mockRequest.identity = { type: "m2mApp", hasFullReadAccess: true, hasFullWriteAccess: false };
    const result = userFactory(mockExecutionContext);
    expect(result).toEqual({
      type: "m2mApp",
      address: NO_WALLET_VIEWER,
      wallets: [],
      hasFullReadAccess: true,
      hasFullWriteAccess: false,
    });
  });

  it("prefers the m2m app over a session cookie, like AuthMiddleware", () => {
    mockRequest.identity = { type: "m2mApp", hasFullReadAccess: true, hasFullWriteAccess: false };
    mockRequest.session = {
      address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      token: "jwt-token",
    };
    const result = userFactory(mockExecutionContext);
    expect(result).toEqual(expect.objectContaining({ type: "m2mApp", address: NO_WALLET_VIEWER, wallets: [] }));
    expect(result).not.toHaveProperty("token");
  });

  it("returns the session user when AuthMiddleware identified a user", () => {
    mockRequest.identity = { type: "session", hasFullReadAccess: true, hasFullWriteAccess: false };
    mockRequest.session = {
      address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      token: "jwt-token",
    };
    const result = userFactory(mockExecutionContext);
    expect(result).toEqual(expect.objectContaining({ type: "session", token: "jwt-token" }));
  });

  it("returns null when request session is undefined", () => {
    mockRequest.session = undefined;
    const result = userFactory(mockExecutionContext);
    expect(result).toBeNull();
  });

  it("returns null when request session is null", () => {
    mockRequest.session = null;
    const result = userFactory(mockExecutionContext);
    expect(result).toBeNull();
  });

  it("returns null when session address is undefined", () => {
    mockRequest.session = {
      address: undefined,
      token: "jwt-token",
    };
    const result = userFactory(mockExecutionContext);
    expect(result).toBeNull();
  });

  it("returns null when session token is undefined", () => {
    mockRequest.session = {
      address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      token: undefined,
    };
    const result = userFactory(mockExecutionContext);
    expect(result).toBeNull();
  });

  describe("type checking", () => {
    it("returns UserParam type", () => {
      mockRequest.session = {
        address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
        token: "jwt-token",
      };
      const result = userFactory(mockExecutionContext);
      if (result !== null) {
        expect(typeof result.address).toBe("string");
      } else {
        expect(result).toBeNull();
      }
    });
  });
});
