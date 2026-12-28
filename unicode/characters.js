import data from "./properties.json" with { type: "json" };
import { characterClass, mergeRanges, withCharacters } from "./ranges.js";

export const lineTerminators = [
  [0x0a, 0x0a],
  [0x0d, 0x0d],
  [0x2028, 0x2029],
];
export const whitespace = mergeRanges([
  ...data.properties.Space_Separator,
  ...lineTerminators,
  [0x09, 0x09],
  [0x0b, 0x0c],
  [0xfeff, 0xfeff],
]);

export const identifierStart = withCharacters(data.properties.ID_Start, {
  add: "$_",
});
export const identifierContinue = withCharacters(data.properties.ID_Continue, {
  add: "$\u200c\u200d",
});

function regexIdentifierCharacters(ranges) {
  return String.raw`[${characterClass(ranges)}&&[\u{0}-\u{ffff}]]`;
}

export const regexIdentifierStart = regexIdentifierCharacters(
  data.properties.ID_Start,
);
export const regexIdentifierContinue = regexIdentifierCharacters(
  data.properties.ID_Continue,
);
