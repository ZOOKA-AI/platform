import { act, type ComponentProps, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProfileEditor } from "@/components/settings/personal";
import {
  createClientComponentRoot,
  requireFixture,
} from "../support/client-component-dom";

const state = vi.hoisted(() => ({
  data: null as { name: string; photo: string } | null,
  mutate: vi.fn(),
  write: vi.fn(),
}));
vi.mock("@/components/settings/use-profile", () => ({
  useProfile: () => ({
    data: state.data,
    mutate: state.mutate,
    isLoading: false,
  }),
}));
vi.mock("@/lib/settings/profile-action", () => ({ writeProfile: state.write }));
vi.mock("next/image", () => ({
  default: ({
    unoptimized: _unused,
    ...props
  }: ComponentProps<"img"> & { unoptimized?: boolean }) =>
    createElement("img", props),
}));

let root: Awaited<ReturnType<typeof createClientComponentRoot>>;
beforeEach(async () => {
  root = await createClientComponentRoot();
  vi.clearAllMocks();
  state.data = {
    name: "Fixture name",
    photo: "data:image/jpeg;base64,/9j/AAAA",
  };
  state.mutate.mockResolvedValue(undefined);
  state.write.mockImplementation(async (_id, value) => value);
});
afterEach(async () => {
  await root.unmount();
  vi.restoreAllMocks();
});
function button(label: string) {
  return requireFixture(
    root.container.find(
      (node) => node.nodeName === "BUTTON" && node.textContent === label
    )
  );
}

it.each([true, false])(
  "retries a failed profile read without writing data (ar=%s)",
  async (ar) => {
    state.data = null;
    await root.render(createElement(ProfileEditor, { id: "actor", ar }));
    expect(
      root.container.find((node) => node.getAttribute("role") === "alert")
    ).toBeDefined();
    await act(async () =>
      button(ar ? "إعادة المحاولة" : "Retry").dispatch("click")
    );
    expect(state.mutate).toHaveBeenCalledWith();
    expect(state.write).not.toHaveBeenCalled();
  }
);

it.each([true, false])(
  "can discard removal or save only a photo removal without resetting the name (ar=%s)",
  async (ar) => {
    await root.render(createElement(ProfileEditor, { id: "actor", ar }));
    await act(async () =>
      button(ar ? "إزالة الصورة" : "Remove photo").dispatch("click")
    );
    expect(
      root.container.find((node) => node.nodeName === "IMG")
    ).toBeUndefined();
    expect(state.write).not.toHaveBeenCalled();
    await act(async () =>
      button(ar ? "إلغاء التعديلات" : "Discard changes").dispatch("click")
    );
    expect(
      root.container.find((node) => node.nodeName === "IMG")
    ).toBeDefined();
    expect(state.write).not.toHaveBeenCalled();
    await act(async () =>
      button(ar ? "إزالة الصورة" : "Remove photo").dispatch("click")
    );
    await act(async () => button(ar ? "حفظ" : "Save").dispatch("click"));
    expect(state.write).toHaveBeenCalledWith("actor", {
      name: "Fixture name",
      photo: "",
    });
    expect(state.mutate).toHaveBeenCalledWith(
      { name: "Fixture name", photo: "" },
      false
    );
  }
);

it("retains the draft on a rejected save for recovery", async () => {
  state.write.mockResolvedValue(null);
  await root.render(createElement(ProfileEditor, { id: "actor", ar: false }));
  await act(async () => button("Remove photo").dispatch("click"));
  await act(async () => button("Save").dispatch("click"));
  expect(root.container.textContent).toContain("Could not save");
  expect(button("Discard changes")).toBeDefined();
  expect(state.mutate).not.toHaveBeenCalled();
});
