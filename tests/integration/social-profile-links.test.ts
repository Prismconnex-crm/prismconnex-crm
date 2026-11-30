import { describe, expect, it } from "vitest";
import { getSocialProfileLink } from "@/lib/integrations/social-profiles";

describe("social profile links", () => {
    it("opens the PrismConnex Instagram profile in the same tab", () => {
        expect(getSocialProfileLink("Instagram")).toEqual({
            href: "https://www.instagram.com/prismconnex/?hl=en",
            target: "_self",
        });
    });

    it("leaves other social providers as non-links", () => {
        expect(getSocialProfileLink("Facebook")).toBeNull();
    });
});
