import base from "../../../vitest.config.mts";
export default {
  ...base,
  envDir: false,
  test: {
    ...base.test,
    include: ["scripts/qa/v6-chat/acceptance.test.mjs"],
    allowOnly: false,
    testTimeout: 100_000,
  },
};
