import assert from "node:assert/strict";
import { test } from "node:test";
import scriptTypes from "../js_script/src/node-types.json" with {
  type: "json",
};
import moduleTypes from "../src/node-types.json" with { type: "json" };

test("node metadata requires numeric digits, expression operands, member properties and a single arrow body", () => {
  for (const { type, field, multiple } of [
    { type: "arrow_function", field: "body", multiple: false },
    { type: "bigint", multiple: false },
    { type: "computed_property_name", multiple: false },
    { type: "member_expression", field: "property", multiple: false },
    { type: "number", multiple: true },
    { type: "parenthesized_expression", multiple: false },
    { type: "sequence_expression", multiple: true },
  ]) {
    for (const nodeTypes of [moduleTypes, scriptTypes]) {
      const node = nodeTypes.find(
        (entry) => entry.named && entry.type === type,
      );
      const label = field ? `${type}.${field}` : type;
      const children = field ? node?.fields?.[field] : node?.children;
      assert.ok(children, label);
      assert.deepEqual(
        [children.required, children.multiple],
        [true, multiple],
        label,
      );
    }
  }
});
