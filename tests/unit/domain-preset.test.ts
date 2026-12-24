import { expect, test } from "vitest";
import { registrationDefaults } from "@/lib/domains/registration-defaults";

test("the link sets exactly the domain and term without authorizing a charge", () => {
  expect(
    registrationDefaults({
      domain: "AbrarHomes.com",
      years: "2",
      acceptRealCharge: "true",
      site: "example",
      action: "CONFIRM_ORDER",
    })
  ).toEqual({ domain: "abrarhomes.com", years: 2 });
});
test("invalid or duplicated input cannot choose a registration", () => {
  for (const years of ["20", ["2", "10"]]) {
    expect(registrationDefaults({ domain: "example.com", years }).domain).toBe(
      ""
    );
  }
  expect(
    registrationDefaults({ domain: "https://example.com", years: "2" }).domain
  ).toBe("");
});
