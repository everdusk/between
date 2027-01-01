import assert from "node:assert/strict";
import { test } from "node:test";
import {
  companionCardTurnFormat, followThroughFormat, obstacleReplyFormat, discussOptionsFormat, withGoalCheck, withFollowUpReason,
  withConversationProgress, withPersonalExploration, withTrialInquiry, withRelationshipInquiry, withAnecdoteOpening,
} from "./companion-reply-format";

test("curiosity does not force a question or change response fields", () => {
  const shape = (format: object) => JSON.stringify(format, (key, value) => key === "description" ? undefined : value);
  const fields = {contextGap:{type:"string"},move:{enum:["question","help","stop"]},askNext:{type:"string"},reply:{type:"string"}};
  const source = {json_schema:{schema:{properties:fields,required:Object.keys(fields)}}};
  const adapted = withRelationshipInquiry(source).json_schema.schema;
  assert.deepEqual(adapted.required, ["contextGap","askNext","move","reply"]);
  assert.deepEqual(adapted.properties.move.enum, fields.move.enum);
  assert.deepEqual(source.json_schema.schema.required, ["contextGap","move","askNext","reply"]);
  assert.equal(withRelationshipInquiry(companionCardTurnFormat), companionCardTurnFormat);
  const opening = {json_schema:{schema:{properties:{storyFocus:{type:"string"},add:{type:"string"},reply:{type:"string",description:""}}}}};
  const quiet = withAnecdoteOpening(opening,false);
  assert.equal(shape(quiet),shape(opening));
  assert.match(quiet.json_schema.schema.properties.reply.description,/Без вопросов/);
  assert.equal(withAnecdoteOpening(source,true),source);
});

test("personal exploration changes writing guidance without changing the delivery contract", () => {
  const shape = (format: object) => JSON.stringify(format, (key, value) => key === "description" ? undefined : value);
  const options = withConversationProgress(discussOptionsFormat, false, false);
  for (const practical of [true, false]) {
    const next = withFollowUpReason(options, practical);
    assert.notEqual(next, options);
    const props = JSON.parse(JSON.stringify(next.json_schema.schema.properties));
    assert.deepEqual(props.nextFocus.required, ["known","change","insight"]);
    props.nextFocus = JSON.parse(JSON.stringify(options.json_schema.schema.properties)).nextFocus;
    assert.equal(shape(props), shape(options.json_schema.schema.properties));
    assert.equal(withFollowUpReason(companionCardTurnFormat, practical), companionCardTurnFormat);
    const typed = withConversationProgress(followThroughFormat, true, false);
    assert.equal(withFollowUpReason(typed, practical), typed);
  }
  assert.notEqual(withGoalCheck(options), options);
  assert.equal(shape(withGoalCheck(options)), shape(options));
  assert.equal(withGoalCheck(companionCardTurnFormat), companionCardTurnFormat);
  for (const base of [companionCardTurnFormat, followThroughFormat]) {
    const before = JSON.stringify(base);
    const adapted = withPersonalExploration(base);
    assert.notEqual(adapted, base);
    assert.equal(shape(adapted), shape(base));
    assert.equal(JSON.stringify(base), before);
    for (const mode of ["loop", "clarify", "ordinary"] as const) {
      const obstacle = obstacleReplyFormat(base, mode);
      assert.equal(withPersonalExploration(obstacle), obstacle);
    }
    const progress = withConversationProgress(base, true, false);
    assert.equal(withPersonalExploration(progress), progress);
    const trial = withTrialInquiry(base);
    assert.equal(withPersonalExploration(trial), trial);
    for (const focus of ["setback", "explore"] as const) {
      const focused = withTrialInquiry(base, undefined, false, focus);
      assert.equal(shape(focused), shape(trial));
      assert.notEqual(JSON.stringify(focused), JSON.stringify(trial));
    }
  }
});
