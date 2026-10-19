import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runLatest, type Pending } from "../src/draft/flight.ts";

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe("runLatest", () => {
  it("runs a single caller once", async () => {
    const runs = new Map<string, Pending<string>>();
    let calls = 0;
    const result = await runLatest(runs, "draft", async () => {
      calls += 1;
      return "a";
    });
    assert.equal(result, "a");
    assert.equal(calls, 1);
    assert.equal(runs.size, 0);
  });

  it("gives a caller who arrives mid-run a fetch that starts after that call", async () => {
    const runs = new Map<string, Pending<string>>();
    const first = gate();
    let followUpStarted!: () => void;
    const followUp = new Promise<void>((resolve) => {
      followUpStarted = resolve;
    });

    const early = runLatest(runs, "draft", () => first.promise.then(() => "early"));
    const click = runLatest(runs, "draft", async () => {
      followUpStarted();
      return "click";
    });

    assert.equal(early, click);
    first.open();
    await followUp;
    assert.equal(await click, "click");
    assert.equal(runs.size, 0);
  });

  it("keeps only the latest follow-up when several callers arrive during one run", async () => {
    const runs = new Map<string, Pending<string>>();
    const first = gate();
    const calls: string[] = [];

    const done = runLatest(runs, "draft", async () => {
      calls.push("first");
      await first.promise;
      return "first";
    });
    runLatest(runs, "draft", async () => {
      calls.push("second");
      return "second";
    });
    runLatest(runs, "draft", async () => {
      calls.push("third");
      return "third";
    });

    first.open();
    assert.equal(await done, "third");
    assert.deepEqual(calls, ["first", "third"]);
    assert.equal(runs.size, 0);
  });

  it("starts a fresh run after the previous one has finished", async () => {
    const runs = new Map<string, Pending<string>>();
    assert.equal(await runLatest(runs, "draft", async () => "a"), "a");
    assert.equal(await runLatest(runs, "draft", async () => "b"), "b");
    assert.equal(runs.size, 0);
  });

  it("retries when a later caller is waiting and the current run fails", async () => {
    const runs = new Map<string, Pending<string>>();
    const first = gate();
    const done = runLatest(runs, "draft", async () => {
      await first.promise;
      throw new Error("stale");
    });
    runLatest(runs, "draft", async () => "fresh");
    first.open();
    assert.equal(await done, "fresh");
    assert.equal(runs.size, 0);
  });

  it("rejects and clears the key when the only run fails", async () => {
    const runs = new Map<string, Pending<string>>();
    await assert.rejects(runLatest(runs, "draft", async () => {
      throw new Error("down");
    }), /down/);
    assert.equal(runs.size, 0);
    assert.equal(await runLatest(runs, "draft", async () => "back"), "back");
  });
});
