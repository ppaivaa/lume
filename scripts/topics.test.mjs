import test from "node:test";
import assert from "node:assert/strict";
import { makeTopicOf } from "./topics.mjs";

const papers = [
  { title: "QM/MM study of a hydrolase transition state", abs: "Free energy barriers from quantum mechanics.", topics: ["QM/MM"] },
  { title: "Hybrid QM/MM dynamics on graphics cards", abs: "Quantum region and electrostatic embedding.", topics: ["QM/MM"] },
  { title: "Fungal polyurethane foam breakdown", abs: "Foam waste is depolymerised by a urethanase.", topics: ["polyurethane degradation"] },
  { title: "A urethanase for polyurethane recycling", abs: "Foam and elastomer waste.", topics: ["polyurethane degradation", "QM/MM"] },
];
const topicOf = makeTopicOf(papers, ["QM/MM", "polyurethane degradation"]);

test("a citation takes the topic whose words it shares", () => {
  assert.equal(topicOf({ title: "Urethanase discovery in foam waste" }), "polyurethane degradation");
  assert.equal(topicOf({ title: "Quantum barriers in enzymes", cited: [{ title: "A QM/MM transition state" }] }), "QM/MM");
});
test("something else has no topic", () => assert.equal(topicOf({ title: "Medieval trade routes" }), ""));
test("of the topics a paper has, the closest; never one it does not have", () => {
  assert.equal(topicOf(papers[3], papers[3].topics), "polyurethane degradation");
  assert.equal(topicOf({ title: "Urethanase foam waste" }, ["QM/MM"]), "QM/MM");
});
test("works before any paper arrives", () => assert.equal(makeTopicOf([], ["QM/MM", "enzyme engineering"])({ title: "Enzyme engineering today" }), "enzyme engineering"));
