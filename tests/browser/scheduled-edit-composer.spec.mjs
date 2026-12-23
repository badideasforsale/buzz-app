import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { test, expect } from "./fixture.mjs";
import { openPage } from "./navigation.mjs";

// Editing a scheduled message opens it in its conversation's composer, and
// the draft set aside comes back once the edit is saved.
test.use({ productionBroker: true, scheduledSends: 3, video: "on" });
// The fixture schedules an hour from now. Put that near noon in the page's
// zone so the time list always has later slots that day.
const offset = 12 - new Date(Date.now() + 3_600_000).getUTCHours();
test.use({ timezoneId: `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}` });

test("a scheduled message is edited in the composer", async ({ page, app }) => {
  await page.goto(app.origin);
  await page.getByRole("button", { name: "Alpha", exact: true }).click();
  const composer = page.getByRole("textbox", { name: /^Message/ });
  await composer.click();
  await page.keyboard.type("my unsent draft");

  await openPage(page, "Messages");
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: /^Scheduled/ })
    .click();
  await expect(page.getByText("Scheduled fixture message 1")).toBeVisible();
  await page
    .getByRole("listitem")
    .filter({ hasText: "Bold" })
    .getByRole("button", { name: "Message actions" })
    .click();
  await page.getByRole("menuitem", { name: "Edit" }).click();

  await expect(page.getByText(/^Editing message scheduled for /)).toBeVisible();
  const editor = page.getByRole("textbox", { name: /^Message/ });
  await expect(editor).toContainText("Bold");
  await expect(editor).toContainText("Beta");
  await expect(editor).not.toContainText("my unsent draft");
  await editor.press("End");
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" and an edit", { delay: 30 });
  await page.keyboard.press("Enter");

  await expect(page.getByText("Scheduled message updated")).toBeVisible();
  await expect(page.getByText(/^Editing message scheduled for /)).toBeHidden();
  await expect(editor).toContainText("my unsent draft");

  const [published] = app.report.scheduledPublications;
  const inner = JSON.parse(published.content);
  console.log("EDITED", inner.content, JSON.stringify(inner.tags));
  expect(inner.content).toContain("and an edit");
  expect(inner.content).toContain("**Bold**");
  expect(inner.tags).toContainEqual(["h", expect.any(String)]);
  expect(published.tags.find(([key]) => key === "d")?.[1].endsWith("2")).toBe(
    true,
  );

  await openPage(page, "Messages");
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: /^Scheduled/ })
    .click();
  await expect(page.getByText("and an edit")).toBeVisible();
});

test("the time of a message being edited changes from its banner, from the keyboard", async ({
  page,
  app,
}) => {
  await page.goto(app.origin);
  await page.getByRole("button", { name: "Alpha", exact: true }).click();
  await openPage(page, "Messages");
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: /^Scheduled/ })
    .click();
  await page
    .getByRole("listitem")
    .filter({ hasText: "Scheduled fixture message 1" })
    .getByRole("button", { name: "Message actions" })
    .click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await expect(page.getByText(/^Editing message scheduled for /)).toBeVisible();

  await page.getByRole("button", { name: /^Change time, / }).click();
  const picker = page.getByRole("dialog", { name: "Change time" });
  // Fixture times are at the current minute, off the list's step.
  const time = picker.getByRole("button", { name: /^Send time: / });
  const input = picker.getByRole("textbox", { name: /time/i });
  const before = await input.inputValue();
  await time.focus();
  await page.keyboard.press("ArrowDown");
  // The list opens on the chosen time, not at midnight.
  await expect(
    page.getByRole("menuitemradio", { name: before, exact: true }),
  ).toBeFocused();
  await page.keyboard.press("ArrowDown");
  const next = (
    await page.locator('[role="menuitemradio"]:focus').textContent()
  )?.trim();
  expect(next).not.toBe(before);
  await page.keyboard.press("Enter");
  await expect(input).toHaveValue(next ?? "");
  await picker.getByRole("button", { name: "Save" }).click();

  await expect(page.getByText(/^Scheduled for /)).toBeVisible();
  // Changing the time leaves the text being edited open.
  await expect(page.getByText(/^Editing message scheduled for /)).toBeVisible();
  const [published] = app.report.scheduledPublications;
  const notBefore = Number(
    published.tags.find(([key]) => key === "not_before")?.[1],
  );
  // Read in the page's time zone, as the list shows it.
  expect(
    await page.evaluate(
      (at) =>
        new Date(at * 1000).toLocaleTimeString([], {
          hour: "numeric",
          minute: "2-digit",
        }),
      notBefore,
    ),
  ).toBe(next);
});

for (const [locale, hour] of [
  ["es-ES", 16],
  ["si-LK", 16],
  ["hi-IN", 20],
  ["fr-CM", 19],
  ["gd", 20],
  ["zh-TW", 12],
  ["en-US-u-hc-h24", 0],
  ["en-US-u-hc-h11", 0],
  ["en-US-u-hc-h11", 12],
])
  test.describe(`localized time entry (${locale}, ${hour}:20)`, () => {
    test.use({ locale, scheduledSends: true });

    test("editing minutes preserves the displayed hour", async ({
      page,
      app,
    }) => {
      const system = locale.includes("-hc-");
      if (!system)
        await page.addInitScript(() =>
          localStorage.setItem(
            "buzz-clock.v1",
            JSON.stringify({ hourCycle: "h12" }),
          ),
        );
      await page.goto(app.origin);
      await page.getByRole("button", { name: "Alpha", exact: true }).click();
      await page
        .getByRole("textbox", { name: /^Message/ })
        .fill("Schedule check");
      await page.getByRole("button", { name: "Schedule send" }).click();
      await page.getByRole("menuitem", { name: /Pick date/ }).click();
      const picker = page.getByRole("dialog", { name: "Schedule send" });
      const input = picker.getByRole("textbox", { name: /time/i });
      if (hour !== 16) {
        // Tomorrow keeps both possible 12-hour readings in range.
        await picker
          .getByRole("gridcell", { selected: true })
          .getByRole("button")
          .focus();
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("Enter");
      }
      await input.fill(`${String(hour).padStart(2, "0")}20`);
      await input.press("Tab");
      if (locale === "gd") {
        // A localized single-letter period must not consume the m in pm.
        await input.fill("820pm");
        await input.press("Tab");
        await expect(input).toHaveAttribute("aria-invalid", "false");
      }
      const displayed = await input.inputValue();
      if (system) {
        // WebKit may ignore the locale extension. Assert the clock the
        // browser actually uses, normalized to editable hours.
        const twelve = await page.evaluate(
          () =>
            Intl.DateTimeFormat([], { hour: "numeric" }).resolvedOptions()
              .hour12,
        );
        expect(displayed.replace(/\s/g, " ")).toBe(
          twelve
            ? hour === 0
              ? "12:20 AM"
              : "12:20 PM"
            : hour === 0
              ? "00:20"
              : "12:20",
        );
      } else if (hour === 16) expect(displayed).toMatch(/4[.:]20/);
      // Edit only the minutes first. Some day periods contain the separator.
      const edited = displayed.replace("20", "21");
      await input.fill(edited);
      await input.press("Tab");
      const schedule = picker.getByRole("button", {
        name: "Schedule",
        exact: true,
      });
      await expect(schedule).toBeEnabled();
      await expect(input).toHaveValue(edited);
      if (hour !== 16) {
        await schedule.click();
        await expect(page.locator("[data-scheduled-bar]")).toBeVisible();
        const [published] = app.report.scheduledPublications;
        const at = Number(
          published.tags.find(([key]) => key === "not_before")?.[1],
        );
        const local = new Date((at + offset * 3600) * 1000);
        expect([local.getUTCHours(), local.getUTCMinutes()]).toEqual([
          hour,
          21,
        ]);
      }
      if (locale !== "es-ES") return;
      // Compact keyboard input can use the same localized period.
      await input.fill(displayed.replace("4:20", "425"));
      await input.press("Tab");
      await expect(schedule).toBeEnabled();
      await expect(input).toHaveValue(displayed.replace("20", "25"));
      // Intl can use different spaces for display and for day-period parts.
      for (const [minute, space] of [
        ["22", " "],
        ["23", "\u202f"],
        ["24", "\u00a0"],
      ]) {
        const changed = displayed.replace("20", minute);
        await input.fill(changed.replace(/\s/g, space));
        await input.press("Tab");
        await expect(schedule).toBeEnabled();
        await expect(input).toHaveValue(changed);
      }
    });
  });

test.describe("with an image", () => {
  test.use({ scheduledSends: 4 });

  test("a scheduled image edits as its file", async ({
    page,
    app,
    context,
  }) => {
    await context.route("**/api/relay/primary/media?**", (route) =>
      route.fulfill({
        path: fileURLToPath(
          new URL("../fixtures/attachment-media/portrait.png", import.meta.url),
        ),
        contentType: "image/png",
      }),
    );
    const staged = Buffer.from("staged");
    const added = Buffer.from("added");
    const descriptor = (name, bytes) => {
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      return {
        name,
        url: `https://primary.example/media/${sha256}.txt`,
        sha256,
        type: "text/plain",
        size: bytes.length,
      };
    };
    // The draft's file uploads first, the edit's second.
    const uploads = [
      descriptor("staged.txt", staged),
      descriptor("added.txt", added),
    ];
    await context.route("**/api/relay/primary/upload", (route) =>
      route.fulfill({ json: uploads.shift() }),
    );
    await page.goto(app.origin);
    // A file staged in the conversation's draft neither blocks nor joins it.
    await page.getByRole("button", { name: "Alpha", exact: true }).click();
    await page.getByLabel("Choose attachments").setInputFiles({
      name: "staged.txt",
      mimeType: "text/plain",
      buffer: staged,
    });
    await expect(
      page.getByRole("button", { name: "Remove staged.txt" }),
    ).toBeVisible();
    await openPage(page, "Messages");
    await page
      .getByRole("navigation", { name: "Pages" })
      .getByRole("button", { name: /^Scheduled/ })
      .click();
    const row = page.getByRole("listitem").filter({ hasText: "notes.pdf" });
    await row.getByRole("button", { name: "Message actions" }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();

    await expect(
      page.getByText(/^Editing message scheduled for /),
    ).toBeVisible();
    const editor = page.getByRole("textbox", { name: /^Message/ });
    await expect(editor).not.toContainText("primary.example");
    await expect(
      page.getByRole("button", { name: "Remove photo.png" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Remove staged.txt" }),
    ).toHaveCount(0);
    // A file attached during the edit joins the message, not the draft.
    await page.getByLabel("Choose attachments").setInputFiles({
      name: "added.txt",
      mimeType: "text/plain",
      buffer: added,
    });
    await expect(
      page.getByRole("button", { name: "Remove added.txt" }),
    ).toBeVisible();
    // A removed file leaves the message; the kept one goes out as it was.
    await page.getByRole("button", { name: "Remove notes.pdf" }).click();
    await editor.click();
    await page.keyboard.type("a caption", { delay: 30 });
    await page.keyboard.press("Enter");
    await expect(page.getByText("Scheduled message updated")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Remove staged.txt" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Remove added.txt" }),
    ).toHaveCount(0);

    const photo = `https://primary.example/media/${"a".repeat(64)}.png`;
    const [published] = app.report.scheduledPublications;
    const inner = JSON.parse(published.content);
    const file = descriptor("added.txt", added);
    expect(inner.content).toBe(
      `a caption\n\n![photo.png](<${photo}>)\n\n[added.txt](<${file.url}>)`,
    );
    expect(inner.tags.filter(([name]) => name === "imeta")).toEqual([
      [
        "imeta",
        `url ${photo}`,
        "m image/png",
        "size 68",
        `x ${"a".repeat(64)}`,
        "filename photo.png",
      ],
      [
        "imeta",
        `url ${file.url}`,
        "m text/plain",
        `size ${added.length}`,
        `x ${file.sha256}`,
        "filename added.txt",
      ],
    ]);
  });
});
