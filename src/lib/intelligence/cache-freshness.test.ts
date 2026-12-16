// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { Engine, sourceHealth } from "./engine";
import { Meter, Transport } from "./transport";
import { newsPollers } from "./news";

const p = newsPollers().find(x => x.name === "SEC releases")!;
const xml = (ttl = "1") => '<rss version="2.0"><channel><ttl>'+ttl+'</ttl><item>'+
  '<title>Fixture bulletin</title><link>https://www.sec.gov/news/fixture</link></item></channel></rss>';
const reply = (age: string, ttl = "1") => new Response(xml(ttl), {
  headers: { "Cache-Control":"public, max-age=900", Age:age, ETag:'"v1"' }
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("subtracts the current Age only, keeping the full max-age for later 304s", async () => {
  const send = vi.fn().mockResolvedValueOnce(reply("780"))
    .mockResolvedValueOnce(new Response(null, {status:304, headers:{Age:"60"}}))
    .mockResolvedValueOnce(new Response(null, {status:304}));
  const read = new Transport(new Meter(),send).reader(sourceHealth(p.name));
  expect((await p.poll(read)).refreshFloorSec).toBe(120);
  expect((await p.poll(read)).refreshFloorSec).toBe(840);
  expect((await p.poll(read)).refreshFloorSec).toBe(900);
  expect(send.mock.calls[1][1].headers["If-None-Match"]).toBe('"v1"');
});

it.each([["780","7",420], ["1200","1",120], ["-1","1",900], ["3.5","1",900],
  ["80s","1",900], ["60, 300","1",900], ["9007199254740992","1",900]] as const)(
  "preserves local and RSS minimums and ignores invalid Age (%s, ttl %s)", async (age, ttl, expected) => {
    const read = new Transport(new Meter(),vi.fn().mockResolvedValue(reply(age,ttl))).reader(sourceHealth(p.name));
    expect((await p.poll(read)).refreshFloorSec).toBe(expected);
  });

it.each([200,304])("drops existing validators and forbids retaining no-store (%i)", async status => {
  const send = vi.fn().mockResolvedValueOnce(reply("0"))
    .mockResolvedValueOnce(new Response(status===304 ? null : xml(), {status,
      headers:{"Cache-Control":"private, no-store, max-age=900", ETag:'"v2"'}}))
    .mockResolvedValueOnce(reply("0"));
  const read = new Transport(new Meter(),send).reader(sourceHealth(p.name));
  await p.poll(read);
  expect((await p.poll(read)).refreshFloorSec).toBe(120);
  await p.poll(read);
  expect(send.mock.calls[1][1].headers["If-None-Match"]).toBe('"v1"');
  expect(send.mock.calls[2][1].headers["If-None-Match"]).toBeUndefined();
});

it.each([[300, "1", 840], [1200, "1", 1200], [300, "20", 1200]] as const)(
  "backs off after failed storage using the prior and response minimum (%i, ttl %s)", async (prior,ttl,expected) => {
    const connect = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(reply("60",ttl)));
    const engine = new Engine({connect} as unknown as Pool,[p],[]);
    const health = {...sourceHealth(p.name),refreshFloorSec:prior};
    const now = Date.now();
    vi.spyOn(Date,"now").mockReturnValue(now);
    vi.spyOn(Math,"random").mockReturnValue(0);
    Object.assign(engine,{running:true, leaseDeadline:now+45000});
    await engine["poll"](p,health);
    expect(connect).toHaveBeenCalledOnce();
    expect(health.failures).toBe(1);
    expect(health.refreshFloorSec).toBe(expected);
    expect(Date.parse(health.nextAttempt!) - now).toBe(expected*1000);
  });

it("preserves response cache minimums when XML parsing fails", async () => {
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response("<rss/>",{
    headers:{"Cache-Control":"max-age=900",Age:"60"}
  })));
  const engine = new Engine({} as Pool,[p],[]);
  const health = sourceHealth(p.name);
  const now = Date.now();
  Object.assign(engine,{running:true, leaseDeadline:now+45000});
  await engine["poll"](p,health);
  expect(health.failures).toBe(1);
  expect(Date.parse(health.nextAttempt!) - now).toBeGreaterThanOrEqual(840000);
});
