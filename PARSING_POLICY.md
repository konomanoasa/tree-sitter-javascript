# Parsing Policy

The parser uses the ECMAScript `Module` goal and strict mode for every input,
regardless of the file extension, the `"type"` field in `package.json`, or the
presence of `import` or `export` declarations.

For example, this is a valid module with a top-level `await` expression.

```js
await ready;
```
