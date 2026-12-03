/**
 * Prividium API End-to-End Tests
 *
 * These tests verify the Prividium mode functionality for the Block Explorer API,
 * including authentication flows, privacy-filtered endpoints, and access control.
 */

import { Test, TestingModule } from "@nestjs/testing";
import { INestApplication } from "@nestjs/common";
import { Repository } from "typeorm";
import { getRepositoryToken } from "@nestjs/typeorm";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/configureApp";
import { AddressTransaction } from "../src/transaction/entities/addressTransaction.entity";
import { Transaction } from "../src/transaction/entities/transaction.entity";
import { TransactionReceipt } from "../src/transaction/entities/transactionReceipt.entity";
import { BlockDetails } from "../src/block/blockDetails.entity";
import { IndexerState } from "../src/indexerState/indexerState.entity";
import { Transfer, TransferType } from "../src/transfer/transfer.entity";
import { AddressTransfer } from "../src/transfer/addressTransfer.entity";
import { TokenType } from "../src/token/token.entity";
import { computeFromToMinMax } from "../src/common/utils";
import { applyPrividiumExpressConfig, applySwaggerAuthMiddleware } from "../src/prividium";
import { ExplorerSessionVerifier } from "../src/auth/explorerSession";
import { ConfigService } from "@nestjs/config";
import { NestExpressApplication } from "@nestjs/platform-express";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import express from "express";
import cookieSession from "cookie-session";
import nock from "nock";

describe("Prividium API (e2e)", () => {
  let app: INestApplication;
  let addressTransactionRepository: Repository<AddressTransaction>;
  let transactionRepository: Repository<Transaction>;
  let transactionReceiptRepository: Repository<TransactionReceipt>;
  let blockRepository: Repository<BlockDetails>;
  let indexerStateRepository: Repository<IndexerState>;
  let agent: request.SuperAgentTest;

  const mockWalletAddress = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
  const mockToken = "mock-jwt-token";

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule.build({ prividium: true })],
    }).compile();

    app = moduleFixture.createNestApplication({ logger: false });
    configureApp(app);
    const configService = moduleFixture.get(ConfigService);
    applyPrividiumExpressConfig(app as NestExpressApplication, {
      sessionSecret: configService.get<string>("prividium.sessionSecret"),
      appUrl: configService.get<string>("appUrl"),
      sessionMaxAge: configService.get<number>("prividium.sessionMaxAge"),
      sessionSameSite: configService.get<"none" | "strict" | "lax">("prividium.sessionSameSite"),
    });

    // Set up Swagger auth middleware before Swagger setup
    applySwaggerAuthMiddleware(
      app as NestExpressApplication,
      configService,
      moduleFixture.get(ExplorerSessionVerifier, { strict: false })
    );

    // Set up Swagger docs
    const swaggerConfig = new DocumentBuilder()
      .setTitle("Block explorer API")
      .setDescription("ZkSync Block Explorer API")
      .setVersion("1.0")
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup("docs", app, document);

    app.enableShutdownHooks();

    await app.init();

    addressTransactionRepository = app.get<Repository<AddressTransaction>>(getRepositoryToken(AddressTransaction));
    transactionRepository = app.get<Repository<Transaction>>(getRepositoryToken(Transaction));
    transactionReceiptRepository = app.get<Repository<TransactionReceipt>>(getRepositoryToken(TransactionReceipt));
    blockRepository = app.get<Repository<BlockDetails>>(getRepositoryToken(BlockDetails));
    indexerStateRepository = app.get<Repository<IndexerState>>(getRepositoryToken(IndexerState));

    await indexerStateRepository.insert({ id: 1, lastReadyBlockNumber: 1 });

    // Set up minimal test data
    await blockRepository.insert({
      number: 1,
      hash: "0x4f86d6647711915ac90e5ef69c29845946f0a55b3feaa0488aece4a359f79cb1",
      timestamp: new Date("2022-11-10T14:44:08.000Z"),
      gasLimit: "0",
      gasUsed: "0",
      baseFeePerGas: "100000000",
      extraData: "0x",
      l1TxCount: 1,
      l2TxCount: 1,
      miner: "0x0000000000000000000000000000000000000000",
    });
  });

  beforeEach(() => {
    agent = request.agent(app.getHttpServer());
  });

  afterAll(async () => {
    // Clean up test data
    await indexerStateRepository.createQueryBuilder().delete().execute();
    await addressTransactionRepository.createQueryBuilder().delete().execute();
    await transactionReceiptRepository.createQueryBuilder().delete().execute();
    await transactionRepository.createQueryBuilder().delete().execute();
    await blockRepository.createQueryBuilder().delete().execute();

    await app.close();
  });

  describe("Authentication Flow", () => {
    let fetchSpy: jest.SpyInstance;

    beforeEach(() => {
      fetchSpy = jest.spyOn(global, "fetch");
    });

    afterEach(() => {
      fetchSpy.mockRestore();
    });

    it("completes auth process with valid token", async () => {
      // Mock successful prividium API response
      fetchSpy
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({
            roles: [{ roleName: "user" }],
          }),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({
            wallets: [mockWalletAddress],
          }),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({
            type: "user",
            expiresAt: new Date(2100, 0, 0).toISOString(),
          }),
        });

      // Login with token
      const loginResponse = await agent.post("/auth/login").send({ token: mockToken }).expect(201);

      expect(loginResponse.body).toEqual({
        address: mockWalletAddress,
        wallets: [mockWalletAddress],
        hasFullReadAccess: false,
        hasFullWriteAccess: false,
      });
      expect(fetchSpy).toHaveBeenCalledWith(expect.any(URL), {
        headers: { Authorization: `Bearer ${mockToken}` },
      });

      // Check authenticated user
      await agent.get("/auth/me").expect(200, {
        address: mockWalletAddress,
        wallets: [mockWalletAddress],
        hasFullReadAccess: false,
        hasFullWriteAccess: false,
      });

      // Logout user
      await agent.post("/auth/logout").expect(201);
      await agent.get("/auth/me").expect(401);
    });

    it("rejects login with forbidden token", async () => {
      // Mock 403 response from permissions API
      fetchSpy.mockResolvedValueOnce({
        status: 403,
        json: jest.fn(),
      });

      await agent.post("/auth/login").send({ token: "invalid-token" }).expect(403);

      expect(fetchSpy).toHaveBeenCalledWith(expect.any(URL), {
        headers: { Authorization: "Bearer invalid-token" },
      });
    });

    it("rejects a token issued to another application and creates no session", async () => {
      fetchSpy
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({
            roles: [{ roleName: "admin", systemPermissions: ["full_read_access", "admin_read"] }],
          }),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({ wallets: [mockWalletAddress] }),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({
            type: "user",
            expiresAt: new Date(2100, 0, 0).toISOString(),
            oauthClientId: "some-dapp",
          }),
        });

      await agent.post("/auth/login").send({ token: "foreign-app-token" }).expect(403);

      await agent.get("/auth/me").expect(401);
    });

    it("handles invalid permissions API response", async () => {
      // Mock invalid response structure
      fetchSpy.mockResolvedValueOnce({
        status: 200,
        json: jest.fn().mockResolvedValue({ invalid: "response" }),
      });

      await agent.post("/auth/login").send({ token: mockToken }).expect(500);
    });

    it("handles permissions API network error", async () => {
      // Mock network error
      fetchSpy.mockRejectedValueOnce(new Error("Network error"));

      await agent.post("/auth/login").send({ token: mockToken }).expect(500);
    });

    it("rejects login when roles API returns 403", async () => {
      fetchSpy
        .mockResolvedValueOnce({
          status: 403,
          json: jest.fn(),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({ wallets: [mockWalletAddress] }),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({
            type: "user",
            expiresAt: new Date(2100, 0, 0).toISOString(),
          }),
        });

      await agent.post("/auth/login").send({ token: mockToken }).expect(403);
    });

    it("rejects login when roles API returns invalid data", async () => {
      fetchSpy
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({ invalid: "response" }),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({ wallets: [mockWalletAddress] }),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({
            type: "user",
            expiresAt: new Date(2100, 0, 0).toISOString(),
          }),
        });

      await agent.post("/auth/login").send({ token: mockToken }).expect(500);
    });
  });

  describe("Swagger Docs Access Control", () => {
    let fetchSpy: jest.SpyInstance;

    beforeEach(() => {
      fetchSpy = jest.spyOn(global, "fetch");
    });

    afterEach(() => {
      fetchSpy.mockRestore();
    });

    it("returns 401 for unauthenticated users accessing /docs", async () => {
      await agent.get("/docs").expect(401);
    });

    it("returns 403 for authenticated non-admin users accessing /docs", async () => {
      // Login as non-admin user
      fetchSpy
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({ roles: [{ roleName: "user" }] }),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({ wallets: [mockWalletAddress] }),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({
            type: "user",
            expiresAt: new Date(2100, 0, 0).toISOString(),
          }),
        });

      await agent.post("/auth/login").send({ token: mockToken }).expect(201);

      // Mock the roles check for /docs access (non-admin)
      fetchSpy.mockResolvedValueOnce({
        status: 200,
        json: jest.fn().mockResolvedValue({
          roles: [{ roleName: "user" }],
          wallets: [{ walletAddress: mockWalletAddress }],
        }),
      });

      await agent.get("/docs").expect(403);
    });

    it("allows admin users to access /docs", async () => {
      // Login as admin user
      fetchSpy
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({
            roles: [{ roleName: "admin", systemPermissions: ["full_read_access"] }],
          }),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({ wallets: [mockWalletAddress] }),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({
            type: "user",
            expiresAt: new Date(2100, 0, 0).toISOString(),
          }),
        });

      await agent.post("/auth/login").send({ token: mockToken }).expect(201);

      // Mock the roles check for /docs access (admin)
      fetchSpy.mockResolvedValueOnce({
        status: 200,
        json: jest.fn().mockResolvedValue({
          roles: [{ roleName: "admin", systemPermissions: ["full_read_access"] }],
          wallets: [{ walletAddress: mockWalletAddress }],
        }),
      });

      const response = await agent.get("/docs");
      // Swagger returns 200 with HTML content
      expect(response.status).toBe(200);
      expect(response.text).toContain("swagger");
    });
  });
  // Cookies minted by a login that did not check the token's application must not outlive the fix.
  describe("Cookie sessions issued before the token's application was checked", () => {
    let fetchSpy: jest.SpyInstance;

    beforeEach(() => {
      fetchSpy = jest.spyOn(global, "fetch");
    });

    afterEach(() => {
      fetchSpy.mockRestore();
    });

    // Signs a session cookie exactly as the explorer does, bypassing the login checks.
    const forgeSessionCookie = async (token: string) => {
      const configService = app.get(ConfigService);
      const minter = express();
      minter.use(
        cookieSession({
          name: "_auth",
          secret: configService.get<string>("prividium.sessionSecret"),
          maxAge: configService.get<number>("prividium.sessionMaxAge"),
          httpOnly: true,
          sameSite: configService.get<"none" | "strict" | "lax">("prividium.sessionSameSite"),
          path: "/",
        })
      );
      minter.get("/", (req, res) => {
        Object.assign(req.session, {
          address: mockWalletAddress,
          wallets: [mockWalletAddress],
          token,
          hasFullReadAccess: true,
          expiresAt: new Date(2100, 0, 0).toISOString(),
        });
        res.end();
      });
      const response = await request(minter).get("/");
      return (response.headers["set-cookie"] as string[]).map((cookie) => cookie.split(";")[0]).join("; ");
    };

    const mockPermissionsApi = (currentSession: Record<string, unknown>) =>
      fetchSpy.mockImplementation(async (url: URL) => ({
        status: 200,
        json: jest.fn().mockResolvedValue(
          url.pathname.endsWith("/current-session")
            ? currentSession
            : {
                roles: [{ roleName: "admin", systemPermissions: ["full_read_access", "admin_read"] }],
                wallets: [{ walletAddress: mockWalletAddress }],
              }
        ),
      }));

    it("still accepts a cookie whose token belongs to the explorer", async () => {
      mockPermissionsApi({ type: "user", expiresAt: new Date(2100, 0, 0).toISOString() });
      const cookie = await forgeSessionCookie("pre-fix-explorer-token");

      await request(app.getHttpServer()).get("/transactions").set("Cookie", cookie).expect(200);
    });

    it("answers /auth/me from the cookie while the permissions API is unavailable", async () => {
      fetchSpy.mockRejectedValue(new Error("ECONNREFUSED"));
      const cookie = await forgeSessionCookie("unverified-explorer-token");

      await request(app.getHttpServer()).get("/auth/me").set("Cookie", cookie).expect(200);
    });

    it("rejects a cookie whose token was issued to another application and clears it", async () => {
      mockPermissionsApi({ type: "user", expiresAt: new Date(2100, 0, 0).toISOString(), oauthClientId: "some-dapp" });
      const cookie = await forgeSessionCookie("pre-fix-foreign-token");

      const response = await request(app.getHttpServer()).get("/transactions").set("Cookie", cookie);

      expect(response.status).toBe(401);
      expect((response.headers["set-cookie"] as string[]).join(";")).toContain("_auth=;");
    });

    it("rejects the same cookie on the docs", async () => {
      mockPermissionsApi({ type: "user", expiresAt: new Date(2100, 0, 0).toISOString(), oauthClientId: "some-dapp" });
      const cookie = await forgeSessionCookie("pre-fix-foreign-token");

      await request(app.getHttpServer()).get("/docs").set("Cookie", cookie).expect(401);
    });

    it("rejects the same cookie on /rpc before forwarding the request", async () => {
      mockPermissionsApi({ type: "user", expiresAt: new Date(2100, 0, 0).toISOString(), oauthClientId: "some-dapp" });
      const cookie = await forgeSessionCookie("pre-fix-rpc-foreign-token");

      const response = await request(app.getHttpServer())
        .post("/rpc")
        .set("Cookie", cookie)
        .send({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] });

      expect(response.status).toBe(401);
      expect((response.headers["set-cookie"] as string[]).join(";")).toContain("_auth=;");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0][0].pathname).toBe("/api/auth/current-session");
    });

    it("remembers a legacy cookie's audience across requests when current-session becomes unavailable", async () => {
      mockPermissionsApi({ type: "user", expiresAt: new Date(2100, 0, 0).toISOString() });
      const cookie = await forgeSessionCookie("pre-fix-migrated-token");
      const response = await request(app.getHttpServer()).get("/blocks").set("Cookie", cookie).expect(200);
      const checkedCookie = (response.headers["set-cookie"] as string[]).map((value) => value.split(";")[0]).join("; ");
      const verifierSpy = jest.spyOn(app.get(ExplorerSessionVerifier, { strict: false }), "verify");
      verifierSpy.mockRejectedValue(new Error("Unexpected 429 response from permissions API"));
      fetchSpy.mockReset().mockRejectedValue(new Error("ECONNREFUSED"));

      try {
        await request(app.getHttpServer()).get("/blocks").set("Cookie", checkedCookie).expect(200);
        expect(verifierSpy).not.toHaveBeenCalled();
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        verifierSpy.mockRestore();
      }
    });
  });

  // `/API/...` reaches the `/api/...` handler, so it must hit the same full read access gate.
  describe("Etherscan API route authorization", () => {
    const otherAddress = "0xc7e0220d02d549c4846A6EC31D89C3B670Ebe35C";
    const otherTxHash = "0x8a008b8dbbc18035e56370abb820e736b705d68d6ac12b203603db8d9ea87e20";
    let fetchSpy: jest.SpyInstance;

    beforeAll(async () => {
      await transactionRepository.insert({
        to: otherAddress,
        from: otherAddress,
        data: "0x",
        value: "0x2386f26fc10000",
        fee: "0x2386f26fc10000",
        nonce: 42,
        blockHash: "0x4f86d6647711915ac90e5ef69c29845946f0a55b3feaa0488aece4a359f79cb1",
        isL1Originated: true,
        hash: otherTxHash,
        transactionIndex: 1,
        blockNumber: 1,
        receivedAt: "2010-11-21T18:16:00.000Z",
        receiptStatus: 0,
        gasLimit: "1000000",
        gasPrice: "100",
        type: 255,
      });
      await transactionReceiptRepository.insert({
        transactionHash: otherTxHash,
        from: otherAddress,
        status: 1,
        gasUsed: "900000",
        cumulativeGasUsed: "1100000",
        contractAddress: null,
        blockNumber: 1,
      });
      await addressTransactionRepository.insert({
        number: 1,
        transactionHash: otherTxHash,
        address: otherAddress,
        blockNumber: 1,
        receivedAt: new Date("2023-01-01"),
        transactionIndex: 1,
      });
    });

    beforeEach(async () => {
      fetchSpy = jest.spyOn(global, "fetch");
      // Ordinary user: a wallet, no full read access, no admin read.
      fetchSpy
        .mockResolvedValueOnce({ status: 200, json: jest.fn().mockResolvedValue({ roles: [{ roleName: "user" }] }) })
        .mockResolvedValueOnce({ status: 200, json: jest.fn().mockResolvedValue({ wallets: [mockWalletAddress] }) })
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({ type: "user", expiresAt: new Date(2100, 0, 0).toISOString() }),
        });
      await agent.post("/auth/login").send({ token: mockToken }).expect(201);
      // The session's live roles: an ordinary user without full read access.
      fetchSpy.mockReset().mockImplementation(async () => ({
        status: 200,
        json: jest.fn().mockResolvedValue({
          roles: [{ roleName: "user" }],
          wallets: [{ walletAddress: mockWalletAddress }],
        }),
      }));
    });

    afterEach(() => {
      fetchSpy.mockRestore();
      nock.cleanAll();
    });

    const FORBIDDEN_RESPONSE = { status: "0", message: "NOTOK", result: "Forbidden request" };
    const VERIFIED_RESPONSE = { status: "1", message: "OK", result: "123" };

    const verificationRequest = {
      contractaddress: otherAddress,
      sourceCode: "// SPDX-License-Identifier: UNLICENSED",
      codeformat: "solidity-single-file",
      contractname: "contracts/HelloWorld.sol:HelloWorld",
      compilerversion: "0.8.17",
      optimizationUsed: "1",
    };

    // Answers the verification request the explorer forwards to the verifier service.
    const mockVerifier = () => {
      const configService = app.get(ConfigService);
      return nock(configService.get<string>("contractVerificationApiUrl"))
        .post(`/v2/verify/${configService.get<number>("chainId")}/${otherAddress.toLowerCase()}`)
        .reply(200, { verificationId: 123 });
    };

    it.each(["/API/account/txlist", "/Api/account/txlist", "/aPi/Account/TxList"])(
      "denies %s to a session without full read access and leaks no transactions",
      async (path) => {
        const response = await agent.get(`${path}?address=${otherAddress}&page=1&offset=10`);

        expect(response.status).not.toBe(200);
        expect([401, 403, 404]).toContain(response.status);
        expect(JSON.stringify(response.body)).not.toContain(otherTxHash);
      }
    );

    it("denies the lower-case api route to a session without full read access", async () => {
      const response = await agent.get(`/api/account/txlist?address=${otherAddress}`);

      expect(response.status).toBe(403);
      expect(JSON.stringify(response.body)).not.toContain(otherTxHash);
    });

    it("denies the api route without a session, bearer token or api key", async () => {
      const response = await request(app.getHttpServer()).get(`/api/account/txlist?address=${otherAddress}`);

      expect(response.status).toBe(401);
      expect(JSON.stringify(response.body)).not.toContain(otherTxHash);
    });

    describe("with a session cookie", () => {
      const profile = (systemPermissions: string[]) => ({
        roles: [{ roleName: "role", systemPermissions }],
        wallets: [{ walletAddress: mockWalletAddress }],
      });

      // Logs in again, then answers the session's live roles with the given permissions.
      const loginWith = async (systemPermissions: string[]) => {
        fetchSpy
          .mockReset()
          .mockResolvedValueOnce({ status: 200, json: jest.fn().mockResolvedValue(profile(systemPermissions)) })
          .mockResolvedValueOnce({ status: 200, json: jest.fn().mockResolvedValue({ wallets: [mockWalletAddress] }) })
          .mockResolvedValueOnce({
            status: 200,
            json: jest.fn().mockResolvedValue({ type: "user", expiresAt: new Date(2100, 0, 0).toISOString() }),
          });
        await agent.post("/auth/login").send({ token: mockToken }).expect(201);
        fetchSpy.mockReset().mockImplementation(async () => ({
          status: 200,
          json: jest.fn().mockResolvedValue(profile(systemPermissions)),
        }));
      };

      const verifyContract = (path: string, body: Record<string, string> = {}) =>
        agent.post(path).send({ ...verificationRequest, ...body });

      it.each(["full_read_access", "full_sequencer_rpc_access"])(
        "allows read endpoints to a session with %s",
        async (permission) => {
          await loginWith([permission]);

          const response = await agent.get(`/api/account/txlist?address=${otherAddress}&page=1&offset=10`);

          expect(response.status).toBe(200);
          expect(JSON.stringify(response.body)).toContain(otherTxHash);
        }
      );

      it.each(["admin_read", "admin_write"])("denies read endpoints to a session with %s only", async (permission) => {
        await loginWith([permission]);

        const response = await agent.get(`/api/account/txlist?address=${otherAddress}&page=1&offset=10`);

        expect(response.status).toBe(403);
        expect(JSON.stringify(response.body)).not.toContain(otherTxHash);
      });

      it.each([
        ["the module and action in the query", "/api?module=contract&action=verifysourcecode", {}],
        ["the module and action in the body", "/api", { module: "contract", action: "verifysourcecode" }],
        ["the contract route", "/api/contract/verifysourcecode", {}],
      ])(
        "refuses contract verification via %s to a session with full read access only",
        async (_, path: string, body: Record<string, string>) => {
          await loginWith(["full_read_access", "admin_read", "admin_write"]);

          const verifier = mockVerifier();

          const response = await verifyContract(path, body);

          expect(response.status).toBe(200);
          expect(response.body).toEqual(FORBIDDEN_RESPONSE);
          expect(verifier.isDone()).toBe(false);
        }
      );

      it.each([
        ["the module and action in the query", "/api?module=contract&action=verifysourcecode", {}],
        ["the module and action in the body", "/api", { module: "contract", action: "verifysourcecode" }],
        ["the contract route", "/api/contract/verifysourcecode", {}],
      ])(
        "submits contract verification via %s for a session with full_sequencer_rpc_access",
        async (_, path: string, body: Record<string, string>) => {
          await loginWith(["full_sequencer_rpc_access"]);
          const verifier = mockVerifier();

          const response = await verifyContract(path, body);

          expect(response.status).toBe(200);
          expect(response.body).toEqual(VERIFIED_RESPONSE);
          expect(verifier.isDone()).toBe(true);
        }
      );
    });

    describe("BFF routes with an m2m app api key", () => {
      const bffGet = (path: string) => request(app.getHttpServer()).get(path).set("x-api-key", "m2m-api-key");

      const mockM2mApp = (systemPermissions: string[]) =>
        fetchSpy.mockReset().mockImplementation(async () => ({
          status: 200,
          json: jest.fn().mockResolvedValue({ id: "app", roles: [{ roleName: "role", systemPermissions }] }),
        }));

      const baseTokenAddress = "0x000000000000000000000000000000000000800a";
      let transferRepository: Repository<Transfer>;
      let addressTransferRepository: Repository<AddressTransfer>;

      // A transfer of otherAddress, so the filtering tests below have something that could leak.
      beforeAll(async () => {
        transferRepository = app.get<Repository<Transfer>>(getRepositoryToken(Transfer));
        addressTransferRepository = app.get<Repository<AddressTransfer>>(getRepositoryToken(AddressTransfer));
        const transfer = {
          from: otherAddress,
          to: otherAddress,
          blockNumber: 1,
          transactionHash: otherTxHash,
          transactionIndex: 1,
          timestamp: new Date("2022-11-21T18:16:51.000Z"),
          type: TransferType.Transfer,
          tokenType: TokenType.BaseToken,
          tokenAddress: baseTokenAddress,
          logIndex: 0,
          isFeeOrRefund: false,
          isInternal: false,
          amount: "100",
        };
        const { identifiers } = await transferRepository.insert({
          ...transfer,
          ...computeFromToMinMax(transfer.from, transfer.to),
        });
        await addressTransferRepository.insert({
          transferNumber: Number(identifiers[0].number),
          address: otherAddress,
          tokenAddress: baseTokenAddress,
          blockNumber: 1,
          timestamp: transfer.timestamp,
          tokenType: TokenType.BaseToken,
          isFeeOrRefund: false,
          logIndex: 0,
          isInternal: false,
        });
      });

      afterAll(async () => {
        await addressTransferRepository.createQueryBuilder().delete().execute();
        await transferRepository.createQueryBuilder().delete().execute();
      });

      it("returns all transactions and transfers to an m2m app with full read access", async () => {
        mockM2mApp(["full_read_access"]);

        const transactions = await bffGet("/transactions");
        const addressTransfers = await bffGet(`/address/${otherAddress}/transfers`);
        const tokenTransfers = await bffGet(`/tokens/${baseTokenAddress}/transfers`);

        expect(transactions.status).toBe(200);
        expect(JSON.stringify(transactions.body.items)).toContain(otherTxHash);
        expect(addressTransfers.status).toBe(200);
        expect(addressTransfers.body.items).toHaveLength(1);
        expect(tokenTransfers.status).toBe(200);
        expect(tokenTransfers.body.items).toHaveLength(1);
      });

      it.each([`/address/${otherAddress}`, `/address/${otherAddress}/logs`])(
        "refuses %s to an m2m app without full read access",
        async (path) => {
          mockM2mApp(["contract_deployment"]);

          const response = await bffGet(path);

          expect(response.status).toBe(403);
        }
      );

      it.each(["/transactions", `/address/${otherAddress}/transfers`, `/tokens/${baseTokenAddress}/transfers`])(
        "returns no private items from %s to an m2m app without full read access",
        async (path) => {
          mockM2mApp(["contract_deployment"]);

          const response = await bffGet(path);

          expect(response.status).toBe(200);
          expect(response.body.items).toEqual([]);
          expect(JSON.stringify(response.body)).not.toContain(otherTxHash);
        }
      );

      it("does not accept the api key on /auth/me", async () => {
        mockM2mApp(["full_read_access"]);

        const response = await bffGet("/auth/me");

        expect(response.status).toBe(401);
        expect(fetchSpy).not.toHaveBeenCalled();
      });

      it("does not accept the api key as an apikey query parameter on BFF routes", async () => {
        mockM2mApp(["full_read_access"]);

        const response = await request(app.getHttpServer()).get("/stats?apikey=m2m-api-key");

        expect(response.status).toBe(401);
        expect(fetchSpy).not.toHaveBeenCalled();
      });

      it("returns any transaction to an m2m app with full read access", async () => {
        mockM2mApp(["full_read_access"]);

        const response = await bffGet(`/transactions/${otherTxHash}`);

        expect(response.status).toBe(200);
        expect(response.body.hash).toBe(otherTxHash);
        expect(fetchSpy).toHaveBeenCalledWith(
          new URL("/api/m2m-app-queries/me", app.get(ConfigService).get("prividium.permissionsApiUrl")),
          expect.objectContaining({ headers: expect.objectContaining({ "x-api-key": "m2m-api-key" }) })
        );
      });

      it("shows an m2m app without full read access only what a user without wallets sees", async () => {
        mockM2mApp(["contract_deployment"]);

        const detail = await bffGet(`/transactions/${otherTxHash}`);
        const list = await bffGet(`/transactions?address=${otherAddress}`);

        expect(detail.status).toBe(404);
        expect(list.status).toBe(200);
        expect(list.body.items).toEqual([]);
        expect(JSON.stringify([detail.body, list.body])).not.toContain(otherTxHash);
      });

      it("serves stats to an m2m app without any permissions", async () => {
        mockM2mApp([]);

        const response = await bffGet("/stats");

        expect(response.status).toBe(200);
        expect(response.body).toEqual(expect.objectContaining({ totalTransactions: expect.any(Number) }));
      });

      it("refuses an api key the permissions API rejects", async () => {
        fetchSpy.mockReset().mockResolvedValue({ status: 401, json: jest.fn() });

        const response = await bffGet("/stats");

        expect(response.status).toBe(401);
      });

      it("does not accept the api key on the RPC proxy", async () => {
        mockM2mApp(["full_sequencer_rpc_access"]);

        const response = await request(app.getHttpServer())
          .post("/rpc")
          .set("x-api-key", "m2m-api-key")
          .send({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] });

        expect(response.status).toBe(401);
        expect(fetchSpy).not.toHaveBeenCalled();
      });
    });

    describe("contract verification with an m2m app api key or a bearer token", () => {
      const verifyContract = (headers: Record<string, string>) =>
        request(app.getHttpServer())
          .post("/api?module=contract&action=verifysourcecode")
          .set(headers)
          .send(verificationRequest);

      const mockPermissions = (systemPermissions: string[]) =>
        fetchSpy.mockReset().mockImplementation(async (url: URL) => ({
          status: 200,
          json: jest.fn().mockResolvedValue(
            url.pathname.endsWith("/current-session")
              ? { type: "user", expiresAt: new Date(2100, 0, 0).toISOString() }
              : {
                  id: "app",
                  roles: [{ roleName: "role", systemPermissions }],
                  wallets: [{ walletAddress: mockWalletAddress }],
                }
          ),
        }));

      it("refuses an m2m app with read access only", async () => {
        mockPermissions(["full_read_access", "admin_read", "admin_write"]);

        const verifier = mockVerifier();

        const response = await verifyContract({ "x-api-key": "m2m-api-key" });

        expect(response.status).toBe(200);
        expect(response.body).toEqual(FORBIDDEN_RESPONSE);
        expect(verifier.isDone()).toBe(false);
      });

      it("lets an m2m app with full_sequencer_rpc_access through", async () => {
        mockPermissions(["full_sequencer_rpc_access"]);

        const verifier = mockVerifier();

        const response = await verifyContract({ "x-api-key": "m2m-api-key" });

        expect(response.status).toBe(200);
        expect(response.body).toEqual(VERIFIED_RESPONSE);
        expect(verifier.isDone()).toBe(true);
      });

      it("refuses a bearer token with read access only", async () => {
        mockPermissions(["full_read_access", "admin_read", "admin_write"]);

        const verifier = mockVerifier();

        // A token of its own: ExplorerSessionVerifier caches which application each token was issued to.
        const response = await verifyContract({ Authorization: "Bearer verifier-token" });

        expect(response.status).toBe(200);
        expect(response.body).toEqual(FORBIDDEN_RESPONSE);
        expect(verifier.isDone()).toBe(false);
      });

      it("lets a bearer token with full_sequencer_rpc_access through", async () => {
        mockPermissions(["full_sequencer_rpc_access"]);

        const verifier = mockVerifier();

        const response = await verifyContract({ Authorization: "Bearer verifier-token" });

        expect(response.status).toBe(200);
        expect(response.body).toEqual(VERIFIED_RESPONSE);
        expect(verifier.isDone()).toBe(true);
      });

      // As hardhat verify and forge verify-contract send it.
      describe("with the m2m app api key as the Etherscan apikey parameter", () => {
        const verifyWithApiKeyInQuery = () =>
          request(app.getHttpServer())
            .post("/api?module=contract&action=verifysourcecode&apikey=m2m-api-key")
            .type("form")
            .send(verificationRequest);

        const verifyWithApiKeyInBody = () =>
          request(app.getHttpServer())
            .post("/api")
            .type("form")
            .send({ module: "contract", action: "verifysourcecode", apikey: "m2m-api-key", ...verificationRequest });

        it.each([
          ["query", verifyWithApiKeyInQuery],
          ["form body", verifyWithApiKeyInBody],
        ])("lets an m2m app with full_sequencer_rpc_access through with the key in the %s", async (_, verify) => {
          mockPermissions(["full_sequencer_rpc_access"]);
          const verifier = mockVerifier();

          const response = await verify();

          expect(response.status).toBe(200);
          expect(response.body).toEqual(VERIFIED_RESPONSE);
          expect(verifier.isDone()).toBe(true);
          expect(fetchSpy).toHaveBeenCalledWith(expect.any(URL), {
            headers: expect.objectContaining({ "x-api-key": "m2m-api-key" }),
            signal: expect.any(AbortSignal),
          });
        });

        it.each([
          ["query", verifyWithApiKeyInQuery],
          ["form body", verifyWithApiKeyInBody],
        ])("refuses an m2m app with read access only with the key in the %s", async (_, verify) => {
          mockPermissions(["full_read_access"]);
          const verifier = mockVerifier();

          const response = await verify();

          expect(response.status).toBe(200);
          expect(response.body).toEqual(FORBIDDEN_RESPONSE);
          expect(verifier.isDone()).toBe(false);
        });

        it("lets an m2m app with read access only read with the key in the query", async () => {
          mockPermissions(["full_read_access"]);

          const response = await request(app.getHttpServer()).get(
            `/api?module=account&action=txlist&address=${otherAddress}&page=1&offset=10&apikey=m2m-api-key`
          );

          expect(response.status).toBe(200);
          expect(JSON.stringify(response.body)).toContain(otherTxHash);
        });
      });
    });

    it("refuses the api route when the bearer token was issued to another application", async () => {
      fetchSpy
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({
            roles: [{ roleName: "admin", systemPermissions: ["full_read_access"] }],
            wallets: [{ walletAddress: mockWalletAddress }],
          }),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({
            type: "user",
            expiresAt: new Date(2100, 0, 0).toISOString(),
            oauthClientId: "some-dapp",
          }),
        });

      const response = await agent
        .get(`/api/account/txlist?address=${otherAddress}`)
        .set("Authorization", "Bearer some-token");

      expect(response.status).toBe(403);
      expect(JSON.stringify(response.body)).not.toContain(otherTxHash);
    });

    it("still refuses an upper-case api route when the bearer token lacks full read access", async () => {
      fetchSpy
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({
            roles: [{ roleName: "user", systemPermissions: [] }],
            wallets: [{ walletAddress: mockWalletAddress }],
          }),
        })
        .mockResolvedValueOnce({
          status: 200,
          json: jest.fn().mockResolvedValue({ type: "user", expiresAt: new Date(2100, 0, 0).toISOString() }),
        });

      const response = await agent
        .get(`/API/account/txlist?address=${otherAddress}`)
        .set("Authorization", "Bearer some-token");

      expect(response.status).toBe(403);
      expect(JSON.stringify(response.body)).not.toContain(otherTxHash);
    });
  });
});
