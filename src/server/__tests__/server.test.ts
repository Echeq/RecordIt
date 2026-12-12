import {describe,expect,it} from '@jest/globals';
import {createCredentialStore} from '../credentials';
import {handleTranslate,type HandlerDeps} from '../handlers';

function translateBody():Record<string,unknown>{return {targetLang:'en',segments:[{id:'seg-1',zh:'今天讲线性代数'},{id:'seg-2',zh:'期中考试在2026年5月10日'}],consent:{cloudTranslation:true}};}
function stubDeps():HandlerDeps{return {
 credentials:createCredentialStore({baseUrl:'https://mock.invalid/v1',chatModel:'mock',transcribeModel:'mock'}),getMode:()=> 'stub',
 provider:{translate:async()=>{throw new Error('not called');},transcribe:async()=>({text:''}),testCredentials:async()=>{throw new Error('not called');}},
};}
describe("POST /v1/translate", () => {
  it("rejects a missing consent with 403", async () => {
    const body = translateBody();
    delete body.consent;
    const result = await handleTranslate(body, stubDeps());
    expect(result.status).toBe(403);
    expect(result.body).toMatchObject({
      error: { code: "consent_required" },
    });
  });

  it("rejects malformed bodies with 400", async () => {
    const cases: unknown[] = [
      null,
      { targetLang: "en" },
      { targetLang: "fr", segments: [{ id: "a", zh: "x" }], consent: { cloudTranslation: true } },
      { targetLang: "en", segments: [], consent: { cloudTranslation: true } },
      {
        targetLang: "en",
        segments: [{ id: "a", zh: "x" }],
        consent: { cloudTranslation: true },
        unexpected: true,
      },
      {
        targetLang: "en",
        segments: [{ id: "a", zh: "x" }],
        consent: { cloudTranslation: "yes" },
      },
      {
        targetLang: "en",
        segments: [{ id: "a", zh: "x" }],
        consent: { cloudTranslation: true },
        apiKey: "sk-client-should-not-send-this",
      },
    ];
    for (const body of cases) {
      const result = await handleTranslate(body, stubDeps());
      expect(result.status).toBe(400);
      expect(result.body).toMatchObject({ error: { code: "validation_error" } });
    }
  });

  it("accepts a valid body and returns one translation per segment", async () => {
    const result = await handleTranslate(translateBody(), stubDeps());
    expect(result.status).toBe(200);
    const body = result.body as {
      translations: {
        id: string;
        text: string;
        lane: string;
        confidence: number;
      }[];
    };
    expect(body.translations).toHaveLength(2);
    expect(body.translations[0]).toEqual({
      id: "seg-1",
      text: "[EN] 今天讲线性代数",
      lane: "mock",
      confidence: 1,
    });
    expect(body.translations[1].id).toBe("seg-2");
  });

  it("uses the Spanish prefix when targetLang is es", async () => {
    const body = translateBody();
    body.targetLang = "es";
    const result = await handleTranslate(body, stubDeps());
    expect(result.status).toBe(200);
    const translations = (result.body as { translations: { text: string }[] })
      .translations;
    expect(translations[0].text).toBe("[ES] 今天讲线性代数");
  });

  it("accepts en->zh and returns the Chinese prefix", async () => {
    const body = translateBody();
    body.sourceLang = "en";
    body.targetLang = "zh";
    body.segments = [{ id: "seg-1", zh: "hello world" }];
    const result = await handleTranslate(body, stubDeps());
    expect(result.status).toBe(200);
    const translations = (result.body as { translations: { text: string }[] })
      .translations;
    expect(translations[0].text).toBe("[ZH] hello world");
  });

  it("rejects the unsupported en->es pair with 400", async () => {
    const body = translateBody();
    body.sourceLang = "en";
    body.targetLang = "es";
    const result = await handleTranslate(body, stubDeps());
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ error: { code: "validation_error" } });
  });
});


describe('translation privacy and failures',()=>{
 it('rejects audio in a translation body',async()=>{
  const result=await handleTranslate({...translateBody(),audio:'AAAA'},stubDeps());
  expect(result.status).toBe(400);expect(result.body).toMatchObject({error:{code:'audio_not_allowed'}});
 });
 it('keeps stub translations deterministic',async()=>{
  expect(await handleTranslate(translateBody(),stubDeps())).toEqual(await handleTranslate(translateBody(),stubDeps()));
 });
 it('maps a provider failure to a typed error',async()=>{
  const deps=stubDeps();const result=await handleTranslate(translateBody(),{...deps,getMode:()=> 'live'});
  expect(result.status).toBe(500);expect(result.body).toMatchObject({error:{code:'internal_error'}});
 });
});
