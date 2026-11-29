import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, seed } from "./fixtures.js";
import { refreshPlanMachineDetails } from "../dist/domain/model.js";
import { ViewModel } from "../dist/presentation/view-model.js";

test("F03: refresh machine details by stable ID without altering prescriptions", () => {
  const { app } = setup();
  const { a, exercise } = seed(app);
  app.exercise({ name: "Chest press", number: "99" });
  const other = app.data.exercises.at(-1);
  const first = app.data.plans[0].items[0];
  const plan = {
    ...app.data.plans[0],
    items: [
      { ...first, kind: "strength", sets: [{ weight: 25.5, reps: 8 }] },
      { ...first, id: "repeat" },
      app.makeItem(other.id),
    ],
  };
  app.exercise({ name: "Updated press", number: "" }, exercise);
  app.archiveExercise(exercise);
  const original = structuredClone(plan);
  const { items, count } = refreshPlanMachineDetails(plan, app.data.exercises);
  assert.equal(count, 2);
  for (const index of [0, 1])
    assert.deepEqual(items[index], {
      ...original.items[index],
      name: "Updated press",
      number: "",
    });
  assert.deepEqual(items[2], original.items[2]);
  assert.deepEqual(plan, original);
  assert.equal(plan.id, a);
  assert.throws(
    () => refreshPlanMachineDetails(plan, [other]),
    /Referenced machine not found/,
  );
});

test("F03: only selected plan is refreshed, including when a workout is active", () => {
  const { app, reopen } = setup();
  const { a, b, exercise } = seed(app);
  app.start(a);
  app.complete(app.data.active.items[0].id, 0);
  app.finish();
  app.start(a);
  app.exercise({ name: "New name", number: "27" }, exercise);
  const before = structuredClone(app.data);
  const vm = new ViewModel(app, app.clock);
  vm.updatePlanMachines(a);
  assert.equal(vm.notice, "Machine details updated in the plan.");
  assert.deepEqual(app.data.plans[0], {
    ...before.plans[0],
    version: before.plans[0].version + 1,
    items: before.plans[0].items.map((item) => ({
      ...item,
      name: "New name",
      number: "27",
    })),
  });
  for (const key of ["active", "sessions", "rotation", "next", "exercises"])
    assert.deepEqual(app.data[key], before[key]);
  assert.deepEqual(app.data.plans[1], before.plans[1]);
  assert.deepEqual(reopen().data, app.data);
  const updated = structuredClone(app.data);
  vm.updatePlanMachines(a);
  assert.equal(vm.notice, "Machine details are already up to date.");
  assert.deepEqual(app.data, updated);
  assert.throws(() => app.updatePlanMachines("missing"), /Plan not found/);
  app.finish();
  app.start(a);
  assert.equal(app.data.active.items[0].name, "New name");
  assert.equal(app.data.active.items[0].number, "27");
  assert.equal(app.updatePlanMachines(b), 1);
});

test("F03: failed machine refresh is atomic and visible", () => {
  const { app, storage, reopen } = setup();
  const { a, exercise } = seed(app);
  app.exercise({ number: "42" }, exercise);
  const before = structuredClone(app.data);
  const vm = new ViewModel(app, app.clock);
  storage.fail = true;
  assert.equal(vm.run(() => vm.updatePlanMachines(a)), false);
  assert.match(vm.error, /Could not save/);
  assert.equal(vm.notice, "");
  assert.deepEqual(app.data, before);
  assert.deepEqual(reopen().data, before);
  storage.fail = false;
  assert.equal(vm.run(() => vm.updatePlanMachines(a)), true);
  assert.equal(app.data.plans[0].items[0].number, "42");
});
