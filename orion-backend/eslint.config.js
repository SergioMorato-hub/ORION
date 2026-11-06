import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**"] },
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", {
        argsIgnorePattern: "^_",
        ignoreRestSiblings: true,
        // Keep dormant deterministic parser helpers visible without suppressing other unused code.
        varsIgnorePattern: "^(?:_|recurringTaskIntent|parseDeterministicIntent|resolveTaskReferenceIntent|resolvePendingOperationReply)$",
      }],
    },
  },
);
