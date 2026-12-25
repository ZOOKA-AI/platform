import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import {
  ecosystemAccountLinks,
  ecosystemCopy,
  ecosystemDestinations,
  ecosystemDirection,
} from "@/lib/marketing/ecosystem";

const allowed = [
  "https://zekr.by.zooka-ai.com/",
  "https://quran.zekr.by.zooka-ai.com/",
  "https://abrarhomes.com/",
  "https://royalharoon.com/",
];

const publicLinks = ecosystemDestinations.flatMap((app) =>
  "secondaryLink" in app ? [app.href, app.secondaryLink.href] : [app.href]
);

test("ecosystem opens only four owner-specified URLs in three app cards", () => {
  assert.deepEqual(publicLinks, allowed);
  const zekr = ecosystemDestinations[0];
  assert.equal(zekr.href, allowed[0]);
  assert.equal(zekr.secondaryLink.href, allowed[1]);
  assert.ok(
    ecosystemDestinations.slice(1).every((app) => !("secondaryLink" in app))
  );
  assert.equal(new Set(ecosystemDestinations.map((app) => app.id)).size, 3);
});

test("public app targets are HTTPS roots with no tokens, parameters or fragments", () => {
  for (const href of publicLinks) {
    const url = new URL(href);
    assert.equal(url.protocol, "https:");
    assert.equal(url.username, "");
    assert.equal(url.password, "");
    assert.equal(url.pathname, "/");
    assert.equal(url.search, "");
    assert.equal(url.hash, "");
  }
});

test("optional ZOOKA account actions are internal existing routes, not external SSO", () => {
  assert.deepEqual(ecosystemAccountLinks, {
    login: "/login",
    register: "/register",
  });
  assert.match(ecosystemCopy.en.accountBody, /does not sign you in to them/);
  assert.match(
    ecosystemCopy.ar.accountBody,
    /لا يُنشئ دخول زوكا جلسة دخول مشتركة/
  );
});

test("ZEKR free direct access and original attribution remain explicit", () => {
  const app = ecosystemDestinations[0];
  assert.equal(app.id, "zekr");
  assert.match(app.action.ar, /مجانًا/);
  assert.match(app.action.en, /free/);
  assert.match(app.secondaryLink.action.ar, /مجانًا/);
  assert.match(app.secondaryLink.action.en, /free/);
  assert.match(app.description.en, /source attributions/);
  assert.match(
    ecosystemCopy.ar.freeNote,
    /لا يتطلب فتح موقعيهما حسابًا في زوكا/
  );
  assert.match(ecosystemCopy.en.freeNote, /without a ZOOKA account/);
});

for (const lang of ["ar", "en"] as const) {
  test(`[${lang}] direction and link labels are localized and distinct`, () => {
    assert.equal(ecosystemDirection(lang), lang === "ar" ? "rtl" : "ltr");
    const labels = ecosystemDestinations.flatMap((app) =>
      "secondaryLink" in app
        ? [app.action[lang], app.secondaryLink.action[lang]]
        : [app.action[lang]]
    );
    assert.equal(new Set(labels).size, allowed.length);
    assert.ok(labels.every((label) => label.trim().length > 0));
    for (const app of ecosystemDestinations) {
      assert.ok(app.name[lang] && app.category[lang] && app.description[lang]);
    }
  });
}

const source = () =>
  readFileSync(
    new URL("../../components/marketing/ecosystem-cards.tsx", import.meta.url),
    "utf8"
  );

test("source exposes a labelled section, responsive lists, 44px controls and focus treatment", () => {
  const tsx = source();
  assert.match(tsx, /aria-labelledby="zooka-ecosystem-heading"/);
  assert.match(tsx, /id="zooka-ecosystem-heading"/);
  assert.ok(tsx.includes("dir={ecosystemDirection(lang)}"));
  assert.match(tsx, /sm:grid-cols-2 lg:grid-cols-3/);
  assert.match(tsx, /min-h-11 min-w-11/);
  assert.match(tsx, /focus-visible:outline-2/);
  assert.match(tsx, /aria-hidden="true"/);
});

test("source uses direct external anchors without referrer, embeds or tracking", () => {
  const tsx = source();
  assert.ok(tsx.includes("href={app.href}"));
  assert.ok(tsx.includes("href={app.secondaryLink.href}"));
  assert.equal([...tsx.matchAll(/referrerPolicy="no-referrer"/g)].length, 2);
  assert.equal([...tsx.matchAll(/rel="noreferrer"/g)].length, 2);
  assert.ok(tsx.includes("href={ecosystemAccountLinks.login}"));
  assert.ok(tsx.includes("href={ecosystemAccountLinks.register}"));
  assert.doesNotMatch(
    tsx,
    /<iframe|<script|<img|dangerouslySetInnerHTML|fetch\s*\(/
  );
});
