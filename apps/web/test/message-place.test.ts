import { describe, expect, it } from "vitest";
import { messagePlace } from "../src/lib/unread-number.ts";

const at = (left: number, right: number, bottom: number) => ({ left, right, bottom });
const laptop = { width: 1280, height: 720 };
const phone = { width: 390, height: 844 };

describe("where the message goes when a box stops a button", () => {
  const margin = at(990, 1050, 340);

  it("leaves a page's top bar clear, in the corner messages always use", () => {
    expect(messagePlace(at(628, 731, 110), margin, laptop)).toBe("bottom-right");
    expect(messagePlace(null, margin, laptop)).toBe("bottom-right");
  });

  it("takes the other corner from a button or a box at the foot", () => {
    expect(messagePlace(at(1100, 1240, 700), margin, laptop)).toBe("bottom-left");
    expect(messagePlace(at(260, 360, 700), margin, laptop)).toBe("bottom-right");
    expect(messagePlace(at(628, 731, 110), at(990, 1050, 680), laptop)).toBe("bottom-left");
  });

  it("goes above only on a narrow screen with the button at the foot", () => {
    expect(messagePlace(at(16, 374, 820), at(16, 374, 300), phone)).toBe("top-center");
    expect(messagePlace(at(300, 374, 110), at(16, 374, 300), phone)).toBe("bottom-right");
  });
});
