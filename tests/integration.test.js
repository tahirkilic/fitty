import { test } from "node:test";
import { APP_VERSION } from "../dist/domain/app-version.js";
import assert from "node:assert/strict";
import {
  LocalRepository,
  encodeBackup,
  decodeBackup,
} from "../dist/infrastructure/storage.js";
import { setup, seed } from "./fixtures.js";
test("F01/F02: catalog identity, archival and save failure preserve data", () => {
  const { app, storage, reopen } = setup();
  const { a, exercise } = seed(app);
  app.exercise({ name: "Chest press", number: "13" });
  assert.notEqual(app.data.exercises[0].id, app.data.exercises[1].id);
  app.archiveExercise(exercise);
  app.start(a);
  assert.equal(app.data.active.items[0].name, "Chest press");
  const before = structuredClone(app.data);
  storage.fail = true;
  assert.throws(
    () => app.set(app.data.active.items[0].id, 0, { weight: 55 }),
    /Could not save/,
  );
  assert.deepEqual(app.data, before);
  storage.fail = false;
  assert.deepEqual(reopen().data, before);
});
test("F03/F04: plan edits and duplication preserve snapshots; manual completion advances visit order", () => {
  const { app } = setup(),
    { a, b } = seed(app);
  app.duplicate(a);
  const copy = app.data.plans[2];
  assert.notEqual(copy.items[0].id, app.data.plans[0].items[0].id);
  app.start(b);
  const original = structuredClone(app.data.active);
  app.plan({ name: "Renamed", rest: 45, items: [] }, b);
  assert.deepEqual(app.data.active, original);
  assert.throws(() => app.start(a), /Resume/);
  app.discard();
  assert.equal(app.data.next, 0);
  app.start(a);
  app.finish();
  assert.equal(app.data.rotation[app.data.next], b);
  app.archivePlan(b);
  assert(!app.data.rotation.includes(b));
});
test("F05: latest eligible per-set results across plans, fallback, undo, recovery", () => {
  const { app, tick, reopen } = setup(),
    { a, b } = seed(app);
  app.start(a);
  let id = app.data.active.items[0].id;
  app.set(id, 0, { weight: 40.5, reps: 9 });
  app.complete(id, 0);
  app.set(id, 1, { weight: 99, reps: 99 });
  app.finish();
  tick(1000);
  app.start(b);
  let i = app.data.active.items[0];
  assert.equal(i.sets[0].weight, 40.5);
  assert.equal(i.sets[0].reps, 9);
  assert.equal(i.sets[1].weight, 0);
  assert.equal(i.sets[0].target.weight, 0);
  app.complete(i.id, 0);
  app.complete(i.id, 0);
  app.addSet(i.id);
  app.removeSet(i.id, 3);
  assert.deepEqual(reopen().data, app.data);
  app.finish();
  tick(1000);
  app.start(a);
  assert.equal(app.data.active.items[0].sets[0].weight, 40.5);
});
test("F06: rest replacement, restart, reload and zero duration", () => {
  const { app, tick, reopen } = setup(),
    { a, b } = seed(app);
  app.start(a);
  const id = app.data.active.items[0].id;
  app.complete(id, 0);
  const until = app.data.active.restUntil;
  tick(30000);
  assert.equal(reopen().data.active.restUntil, until);
  app.complete(id, 1);
  assert.equal(app.data.active.restUntil, until + 30000);
  app.timer("skip");
  assert.equal(app.data.active.restUntil, null);
  app.timer("restart");
  assert.equal(app.data.active.restUntil, until + 30000);
  app.finish();
  assert.equal(app.data.sessions[0].restUntil, null);
  app.start(b);
  app.complete(app.data.active.items[0].id, 0);
  assert.equal(app.data.active.restUntil, null);
});
test("F07/F08: session edit safeguards and selected plan updates preserve history", () => {
  const { app } = setup(),
    { a, exercise } = seed(app);
  app.start(a);
  const first = app.data.active.items[0].id;
  app.complete(first, 0);
  assert.throws(() => app.removeExercise(first), /Recorded/);
  assert.throws(() => app.removeSet(first, 0), /Undo/);
  const recorded = structuredClone(app.data.active.items[0]);
  app.addExercise(exercise);
  assert.equal(app.data.active.items.length, 2);
  assert.deepEqual(app.data.active.items[0], recorded);
  const added = app.data.active.items[1].id;
  assert.notEqual(added, first);
  app.move(added, -1);
  app.addSet(first);
  app.set(first, 0, { weight: 99 });
  app.updateExercisePlan(first);
  app.finish();
  assert.equal(app.data.plans[0].items.length, 1);
  assert.equal(app.data.plans[0].items[0].sets.length, 4);
  assert.equal(app.data.plans[0].items[0].sets[0].weight, 99);
  assert.equal(app.data.sessions[0].items[1].sets[0].weight, 99);
  assert.equal(app.data.sessions[0].items[0].skipped, true);
  app.exercise({ name: "Changed catalog", number: "100" }, exercise);
  assert.equal(app.data.sessions[0].items[1].name, "Chest press");
});
test("F08: conflicts do not overwrite newer plans or lose active results", () => {
  const { app } = setup(),
    { a } = seed(app);
  app.start(a);
  app.addSet(app.data.active.items[0].id);
  app.plan({ name: "New plan", rest: 22, items: [] }, a);
  assert.throws(
    () => app.updateExercisePlan(app.data.active.items[0].id),
    /changed/,
  );
  assert(app.data.active);
  assert.equal(app.data.sessions.length, 0);
  app.finish();
  assert.equal(app.data.plans[0].name, "New plan");
});
test("F10: backup round trip, malformed restore, complete active session and atomic failure", () => {
  const { app, clock, storage } = setup(),
    { a } = seed(app);
  app.start(a);
  app.set(app.data.active.items[0].id, 0, { weight: 12.75, reps: 8 });
  const text = encodeBackup(app.data, clock.iso());
  assert.equal(JSON.parse(text).appVersion, APP_VERSION);
  assert.deepEqual(decodeBackup(text), app.data);
  assert.throws(() => decodeBackup("{oops"));
  const bad = JSON.parse(text);
  bad.data.active.items[0].exerciseId = "missing";
  const before = structuredClone(app.data);
  assert.throws(() => decodeBackup(JSON.stringify(bad)));
  bad.schemaVersion = 99;
  assert.throws(() => decodeBackup(JSON.stringify(bad)));
  assert.deepEqual(app.data, before);
  storage.fail = true;
  assert.throws(() => app.restore(decodeBackup(text)));
  assert.deepEqual(app.data, before);
});
test("F01: two open windows cannot silently overwrite each other; unknown schema kept", () => {
  const { app, storage, reopen } = setup();
  seed(app);
  const other = reopen();
  app.exercise({ name: "New", number: "" });
  assert.throws(
    () => other.exercise({ name: "Lost", number: "" }),
    /another window/,
  );
  storage.setItem(
    "fitty.fitness.v1",
    JSON.stringify({ schemaVersion: 20, data: {} }),
  );
  assert.throws(() => new LocalRepository(storage).load(), /Unsupported/);
  assert.equal(
    JSON.parse(storage.getItem("fitty.fitness.v1")).schemaVersion,
    20,
  );
});

test("F07 regression: completing a skipped exercise returns it to training", () => {
  const { app } = setup();
  const { a } = seed(app);
  app.start(a);
  const id = app.data.active.items[0].id;
  app.skip(id);
  assert.equal(app.data.active.items[0].skipped, true);
  app.complete(id, 0);
  assert.equal(app.data.active.items[0].skipped, false);
  assert.throws(() => app.skip(id), /recorded sets/);
  app.finish();
  assert.equal(app.data.sessions[0].items[0].sets[0].done, true);
});

test("F02/F04/F09: new workouts use current catalog numbers and preserve existing snapshots", () => {
  const { app, reopen } = setup();
  const { a, b, exercise } = seed(app);
  const plan = app.data.plans.find((p) => p.id === b);
  app.plan({ items: plan.items.map((item) => ({ ...item, number: "" })) }, b);
  app.start(a);
  app.complete(app.data.active.items[0].id, 0);
  app.finish();
  const history = structuredClone(app.data.sessions);
  const plans = structuredClone(app.data.plans);
  app.exercise({ number: "27" }, exercise);
  let restored = reopen();
  restored.start(b);
  assert.equal(restored.data.active.items[0].number, "27");
  assert.equal(restored.data.active.base[0].number, "27");
  assert.match(
    restored.exercisePlanUpdateReason(restored.data.active.items[0].id),
    /No prescription/,
  );
  assert.deepEqual(restored.data.plans, plans);
  const active = structuredClone(restored.data.active);
  restored.exercise({ number: "" }, exercise);
  restored = reopen();
  assert.deepEqual(restored.data.active, active);
  assert.deepEqual(restored.data.sessions, history);
  restored.finish();
  assert.equal(restored.data.sessions[1].items[0].number, "27");
  restored.start(a);
  assert.equal(restored.data.active.items[0].number, "");
  assert.deepEqual(restored.data.plans, plans);
  assert.equal(restored.data.sessions[0].items[0].number, "12");
});

test("F05/F09/F10: timed cardio remains a regular exercise through recovery, history and backup", () => {
  const { app, clock, reopen } = setup();
  app.exercise({
    name: "Cross trainer",
    kind: "cardio",
    number: "7",
  });
  const exercise = app.data.exercises[0];
  app.plan({ name: "Cardio", rest: 0, items: [app.makeItem(exercise.id)] });
  const planId = app.data.plans[0].id;
  app.start(planId);
  const item = app.data.active.items[0];
  app.set(item.id, 0, { durationSeconds: 600 });
  app.complete(item.id, 0);
  assert.equal(reopen().data.active.items[0].sets[0].durationSeconds, 600);
  app.finish();
  const history = structuredClone(app.data.sessions);
  assert.equal(history[0].items[0].name, "Cross trainer");
  assert.equal(history[0].items[0].sets[0].durationSeconds, 600);
  const restored = reopen();
  restored.restore(decodeBackup(encodeBackup(app.data, clock.iso())));
  assert.deepEqual(restored.data.sessions, history);
  restored.start(planId);
  assert.equal(restored.data.active.items[0].sets[0].durationSeconds, 600);
  assert.deepEqual(restored.data.sessions, history);
});

test("F07: reordering in both directions persists results without changing the plan or history", () => {
  const { app, reopen } = setup(),
    { a, exercise } = seed(app);
  app.start(a);
  app.complete(app.data.active.items[0].id, 0);
  app.finish();
  app.start(a);
  app.addExercise(exercise);
  app.addExercise(exercise);
  app.complete(app.data.active.items[0].id, 0);
  app.skip(app.data.active.items[1].id);
  const before = structuredClone(app.data);
  const id = app.data.active.items[0].id;
  app.move(id, 2);
  assert.deepEqual(app.data.active.items, [
    before.active.items[1],
    before.active.items[2],
    before.active.items[0],
  ]);
  assert.deepEqual(reopen().data, app.data);
  assert.deepEqual(app.data.plans, before.plans);
  assert.deepEqual(app.data.sessions, before.sessions);
  app.move(id, -2);
  assert.deepEqual(app.data.active.items, before.active.items);
});

test("F09: history deletion preserves other data and recalculates future prefilling from remaining history", () => {
  const { app, clock, tick, reopen } = setup(),
    { a, b } = seed(app);
  app.start(a);
  app.set(app.data.active.items[0].id, 0, { weight: 25, reps: 8 });
  app.complete(app.data.active.items[0].id, 0);
  app.finish();
  const older = structuredClone(app.data.sessions[0]);
  tick(86400000);
  app.start(b);
  app.set(app.data.active.items[0].id, 0, { weight: 40, reps: 9 });
  app.complete(app.data.active.items[0].id, 0);
  app.finish();
  const deletedId = app.data.sessions[1].id;
  app.start(a);
  assert.equal(app.data.active.items[0].sets[0].weight, 40);
  const before = structuredClone(app.data);
  app.deleteSession(deletedId);
  assert.deepEqual(app.data, { ...before, sessions: [older] });
  assert.deepEqual(reopen().data, app.data);
  assert.deepEqual(decodeBackup(encodeBackup(app.data, clock.iso())), app.data);
  app.discard();
  app.start(b);
  assert.equal(app.data.active.items[0].sets[0].weight, 25);
  assert.equal(app.data.active.items[0].sets[0].reps, 8);
  app.deleteSession(older.id);
  assert.deepEqual(app.data.sessions, []);
  app.discard();
  app.start(a);
  assert.equal(app.data.active.items[0].sets[0].weight, 0);
  assert.equal(app.data.active.items[0].sets[0].previous, null);
});
test("F09: history deletion rejects unknown/active IDs and failed writes without changing data", () => {
  const { app, storage, reopen } = setup(),
    { a, b } = seed(app);
  app.start(a);
  app.complete(app.data.active.items[0].id, 0);
  app.finish();
  app.start(b);
  const before = structuredClone(app.data);
  const raw = storage.getItem("fitty.fitness.v1");
  for (const id of ["missing", app.data.active.id])
    assert.throws(() => app.deleteSession(id), /not found/);
  assert.deepEqual(app.data, before);
  storage.fail = true;
  assert.throws(
    () => app.deleteSession(app.data.sessions[0].id),
    /Could not save/,
  );
  assert.deepEqual(app.data, before);
  assert.equal(storage.getItem("fitty.fitness.v1"), raw);
  assert.deepEqual(reopen().data, before);
});
