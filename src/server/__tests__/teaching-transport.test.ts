import {
  afterEach,
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createBingyanServer } from "../main";
import { loadConfig } from "../config";
import { pack } from "@/domain/__tests__/fixtures/teaching-pack";
const original = globalThis.fetch;
let server: Server, base: string;
const body = {
  session: pack.session,
  segments: [
    {
      id: "calc-05",
      index: 0,
      startMs: 0,
      endMs: 1,
      zh: "CLASSROOM PRIVATE",
      confidence: 1,
    },
  ],
  consent: { cloudSummary: true },
};
const logs: string[] = [];
let notifyCancelled: () => void = () => undefined;
let spy: ReturnType<typeof jest.spyOn>;
beforeAll(async () => {
  spy = jest.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    const line = args.join(" ");
    logs.push(line);
    if (line.includes("client_cancelled")) notifyCancelled();
  });
  server = createBingyanServer(
    loadConfig({
      OPENAI_API_KEY: "MOCK-PRIVATE-KEY",
      STUB_MODE: "false",
      SETTINGS_TOKEN: "TEST2345",
    }),
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => {
  globalThis.fetch = original;
  logs.length = 0;
});
afterAll(async () => {
  spy.mockRestore();
  await new Promise<void>((r) => server.close(() => r()));
});
function call(
  id: string,
  timeout?: string,
  payload: unknown = body,
  path = "/v1/study-pack/v3",
) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = httpRequest(
      `${base}${path}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-recordit-request-id": id,
          ...(timeout ? { "x-recordit-timeout-ms": timeout } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode!,
            body: Buffer.concat(chunks).toString(),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify(payload));
  });
}
describe("real HTTP transport to mock AI", () => {
  it.each([
    ["zh", "zh"],
    ["zh", "en"],
    ["en", "zh"],
    ["en", "en"],
  ] as const)(
    "accepts %s -> %s for extraction and merge through HTTP, validation and provider",
    async (sourceLanguage, studyPackLanguage) => {
      const observed: unknown[] = [];
      globalThis.fetch = (async (_url, init) => {
        const request = JSON.parse(String(init?.body));
        const data = JSON.parse(request.messages[1].content);
        observed.push(data.session);
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: JSON.stringify(data.session.studyPackLanguage === 'zh'
                  ? {...pack,courseSummary:{...pack.courseSummary,overview:'导数描述瞬时变化率，它是平均变化率在区间收缩时的极限。'}} : pack) },
                finish_reason: "stop",
              },
            ],
          }),
        );
      }) as typeof fetch;
      const session = {
        ...body.session,
        id: `lang-${sourceLanguage}-${studyPackLanguage}`,
        sourceLanguage,
        studyPackLanguage,
      };
      const payload = { ...body, session };
      const extraction = await call(
        `extract-${sourceLanguage}-${studyPackLanguage}`,
        undefined,
        payload,
      );
      expect(extraction.status).toBe(200);
      expect(JSON.parse(extraction.body).session).toMatchObject({
        sourceLanguage,
        studyPackLanguage,
      });
      const merged = await call(
        `merge-${sourceLanguage}-${studyPackLanguage}`,
        undefined,
        {
          ...payload,
          packs: [
            { ...pack, session },
            { ...pack, session },
          ],
        },
        "/v1/study-pack/v3/merge",
      );
      expect(merged.status).toBe(200);
      expect(JSON.parse(merged.body).session).toMatchObject({
        sourceLanguage,
        studyPackLanguage,
      });
      expect(observed).toEqual([session, session]);
    },
  );
  it("serves a v3 pack with server credentials without requiring a student admin token", async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: { content: JSON.stringify(pack) },
              finish_reason: "stop",
            },
          ],
        }),
      )) as typeof fetch;
    const result = await call("ordinary-student-1");
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body).schemaVersion).toBe("LecturePack JSON v3");
    expect(result.body).not.toMatch(/MOCK-PRIVATE-KEY|TEST2345/);
  });
  it("returns a structured 504 for a stalled upstream, with safe request stage evidence", async () => {
    let calls = 0,
      signal: AbortSignal | undefined;
    globalThis.fetch = ((_url, init) => {
      calls++;
      signal = init?.signal as AbortSignal;
      return new Promise((_resolve, reject) =>
        signal?.addEventListener("abort", () => reject(signal?.reason)),
      );
    }) as typeof fetch;
    const result = await call("transport-timeout-1", "25");
    expect(result.status).toBe(504);
    expect(JSON.parse(result.body)).toMatchObject({
      requestId: "transport-timeout-1",
      error: { code: "provider_timeout" },
    });
    expect(calls).toBe(1);
    expect(signal?.aborted).toBe(true);
    expect(logs.join("\n")).toContain("server_timeout");
    expect(logs.join("\n")).not.toMatch(
      /CLASSROOM PRIVATE|MOCK-PRIVATE-KEY|authorization/i,
    );
  });
  it("blocks concurrent paid work and aborts upstream when the client disconnects", async () => {
    const cancellationLogged = new Promise<void>((r) => (notifyCancelled = r));
    let notify: () => void = () => undefined;
    const started = new Promise<void>((r) => (notify = r));
    let aborted: () => void = () => undefined;
    const stopped = new Promise<void>((r) => (aborted = r));
    let calls = 0;
    globalThis.fetch = ((_url, init) => {
      calls++;
      notify();
      return new Promise((_resolve, reject) =>
        init?.signal?.addEventListener("abort", () => {
          aborted();
          reject(init.signal?.reason);
        }),
      );
    }) as typeof fetch;
    const req = httpRequest(
      `${base}/v1/study-pack/v3`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-recordit-request-id": "disconnect-test-1",
        },
      },
      () => undefined,
    );
    req.on("error", () => undefined);
    req.end(JSON.stringify(body));
    await started;
    const duplicate = await call("duplicate-test-1");
    expect(duplicate.status).toBe(409);
    expect(calls).toBe(1);
    req.destroy();
    await stopped;
    await cancellationLogged;
    expect(logs.join("\n")).toContain("client_cancelled");
  });
});


describe('v3 is the only cloud study-pack API',()=>{
 it.each(['/v1/study-pack','/v1/study-pack/merge'])('retires %s without calling a provider',async(path)=>{
  let calls=0;globalThis.fetch=(async()=>{calls++;throw new Error('retired endpoints must not generate');}) as typeof fetch;
  const result=await call('retired-v2',undefined,body,path);
  expect(result.status).toBe(410);expect(JSON.parse(result.body)).toMatchObject({error:{code:'study_pack_version_retired'}});
  expect(result.body).toContain('/v1/study-pack/v3');expect(calls).toBe(0);
 });
});
