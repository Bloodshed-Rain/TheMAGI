import { describe, it, expect } from "vitest";
import { CHARACTER_SECTIONS, parseCharacterRead } from "../src/characterRead";
import { SYSTEM_PROMPT_CHARACTER_BLURB } from "../src/pipeline/prompt";

describe("parseCharacterRead", () => {
  const text = [
    "READ: You win neutral about as often as you lose it. The stocks you give away are on the way back.",
    "FIX FIRST [offstage]: 11 of 19 low recoveries ended in a lost stock. Recover high when you have the height.",
    "ALSO FIX [pressure]: From the ledge you roll in 13 of 29 times, and 8 of those were punished.",
    "KEEP DOING [punish]: Going just off stage to edgeguard took the stock on 8 of 14.",
  ].join("\n");

  it("reads the four labelled lines and the section each point is about", () => {
    expect(parseCharacterRead(text)).toEqual({
      read: "You win neutral about as often as you lose it. The stocks you give away are on the way back.",
      fixFirst: {
        text: "11 of 19 low recoveries ended in a lost stock. Recover high when you have the height.",
        section: "offstage",
      },
      alsoFix: {
        text: "From the ledge you roll in 13 of 29 times, and 8 of those were punished.",
        section: "pressure",
      },
      keepDoing: { text: "Going just off stage to edgeguard took the stock on 8 of 14.", section: "punish" },
    });
  });

  it("tolerates bold labels, bullets and a missing area", () => {
    const parsed = parseCharacterRead(
      "**READ:** Solid neutral.\n- **FIX FIRST [Deaths]:** No DI on 9 of 41.\n* KEEP DOING: Edgeguards.",
    );
    expect(parsed?.read).toBe("Solid neutral.");
    expect(parsed?.fixFirst).toEqual({ text: "No DI on 9 of 41.", section: "deaths" });
    expect(parsed?.keepDoing).toEqual({ text: "Edgeguards.", section: null });
    expect(parsed?.alsoFix).toBeNull();
  });

  it("drops a part the model marked as none", () => {
    const parsed = parseCharacterRead("READ: Fine.\nFIX FIRST [neutral]: Whiffs.\nALSO FIX: none\nKEEP DOING: None.");
    expect(parsed?.alsoFix).toBeNull();
    expect(parsed?.keepDoing).toBeNull();
  });

  it("links no section when the model names one that does not exist", () => {
    const parsed = parseCharacterRead("READ: Fine.\nFIX FIRST [movement]: Wavedash more.");
    expect(parsed?.fixFirst).toEqual({ text: "Wavedash more.", section: null });
  });

  it("does not treat a label word in the middle of a sentence as a label", () => {
    const parsed = parseCharacterRead(
      "READ: You read: the opponent well.\nFIX FIRST [neutral]: Keep doing: nothing new.",
    );
    expect(parsed?.read).toBe("You read: the opponent well.");
    expect(parsed?.fixFirst?.text).toBe("Keep doing: nothing new.");
    expect(parsed?.keepDoing).toBeNull();
  });

  it("returns null for a read stored as free text, so it is shown as written", () => {
    expect(parseCharacterRead("You are doing well. Work on recovery. Try recovering high.")).toBeNull();
    expect(parseCharacterRead("")).toBeNull();
  });
});

describe("the character read prompt and its parser agree", () => {
  it("asks for the labels the parser reads", () => {
    for (const label of ["READ:", "FIX FIRST [area]:", "ALSO FIX [area]:", "KEEP DOING [area]:"]) {
      expect(SYSTEM_PROMPT_CHARACTER_BLURB).toContain(label);
    }
  });

  it("offers exactly the page's section ids as areas", () => {
    for (const section of CHARACTER_SECTIONS) {
      expect(SYSTEM_PROMPT_CHARACTER_BLURB).toContain(`${section.id} (`);
    }
  });

  it("stays scoped to games with the one character", () => {
    expect(SYSTEM_PROMPT_CHARACTER_BLURB).toContain("never mention their other characters or lifetime record");
  });
});
