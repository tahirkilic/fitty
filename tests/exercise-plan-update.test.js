import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, seed } from "./fixtures.js";
import { ViewModel } from "../dist/presentation/view-model.js";

test("F08: update one exercise explicitly, persist and preserve snapshots", () => {
  const { app, reopen } = setup();
  const { a, b, exercise } = seed(app);
  app.start(b);
  app.complete(app.data.active.items[0].id, 0);
  app.finish([]);
  app.start(a);
  const id = app.data.active.items[0].id;
  const original = structuredClone(app.data);
  assert.match(app.exercisePlanUpdateReason(id), /No prescription/);
  app.complete(id, 0);
  assert.match(app.exercisePlanUpdateReason(id), /No prescription/);
  app.set(id, 0, { weight: 42.5, reps: 8 });
  app.addSet(id);
  app.addExercise(exercise);
  const added = app.data.active.items[1].id;
  const vm = new ViewModel(app, app.clock);
  assert.equal(vm.exercisePlanUpdateReason(id), "");
  assert.equal(vm.exercisePlanUpdateReason(added), "");
  vm.updateExercisePlan(id);
  assert.match(vm.exercisePlanUpdateReason(id), /No prescription/);
  assert.equal(app.data.plans[0].items.length, 1);
  assert.deepEqual(app.data.plans[0].items[0].sets[0], {
    weight: 42.5,
    reps: 8,
  });
  assert.equal(app.data.plans[0].items[0].sets.length, 4);
  assert.deepEqual(app.data.plans[1], original.plans[1]);
  assert.deepEqual(app.data.sessions, original.sessions);
  assert.deepEqual(app.data.active.base, original.active.base);
  assert.deepEqual(
    app.data.active.items[0].sets[0].target,
    original.active.items[0].sets[0].target,
  );
  const restored = reopen();
  assert.match(restored.exercisePlanUpdateReason(id), /No prescription/);
  assert.equal(restored.planUpdateConflict, false);
  restored.updateExercisePlan(added);
  assert.equal(restored.changes().length, 0);
  restored.set(id, 0, { weight: 45 });
  assert.equal(restored.exercisePlanUpdateReason(id), "");
  restored.updateExercisePlan(id);
  restored.finish([]);
  assert.equal(restored.data.plans[0].items[0].sets[0].weight, 45);
  assert.equal(restored.data.sessions[1].items[0].sets[0].done, true);
});

test("F08: stale plans and failed saves cannot overwrite existing data", () => {
  const { app, storage } = setup();
  const { a } = seed(app);
  app.start(a);
  const id = app.data.active.items[0].id;
  app.set(id, 0, { weight: 20 });
  const before = structuredClone(app.data);
  storage.fail = true;
  assert.throws(() => app.updateExercisePlan(id), /Could not save/);
  assert.deepEqual(app.data, before);
  storage.fail = false;
  app.updateExercisePlan(id);
  app.set(id, 0, { weight: 25 });
  app.plan({ name: "Newer plan" }, a);
  assert.match(app.exercisePlanUpdateReason(id), /changed/);
  assert.throws(() => app.updateExercisePlan(id), /changed/);
  assert.throws(() => app.finish([id]), /changed/);
  app.finish([]);
  assert.equal(app.data.plans[0].items[0].sets[0].weight, 20);
});
