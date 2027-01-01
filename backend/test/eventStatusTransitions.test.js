const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
    isEventStatusTransitionAllowed
} = require("../src/utils/eventStatusTransitions");

test("event lifecycle permits only the defined forward and safe unpublish transitions", () => {
    assert.equal(isEventStatusTransitionAllowed("DRAFT", "PUBLISHED"), true);
    assert.equal(isEventStatusTransitionAllowed("DRAFT", "CANCELLED"), true);
    assert.equal(isEventStatusTransitionAllowed("PUBLISHED", "CANCELLED"), true);
    assert.equal(isEventStatusTransitionAllowed("PUBLISHED", "COMPLETED"), true);
    assert.equal(isEventStatusTransitionAllowed("PUBLISHED", "DRAFT"), true);
    assert.equal(isEventStatusTransitionAllowed("PUBLISHED", "DRAFT", true), false);
    assert.equal(isEventStatusTransitionAllowed("CANCELLED", "PUBLISHED"), false);
    assert.equal(isEventStatusTransitionAllowed("COMPLETED", "CANCELLED"), false);
    assert.equal(isEventStatusTransitionAllowed("DRAFT", "COMPLETED"), false);
    assert.equal(isEventStatusTransitionAllowed("PUBLISHED", "PUBLISHED"), true);
});
