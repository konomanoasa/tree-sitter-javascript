import data from "./properties.json" with { type: "json" };
import { withCharacters } from "./ranges.js";

export const identifierStart = withCharacters(data.properties.ID_Start, "$_");
export const identifierContinue = withCharacters(
  data.properties.ID_Continue,
  "$\u200c\u200d",
);
