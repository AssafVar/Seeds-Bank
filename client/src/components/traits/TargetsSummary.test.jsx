import { render, screen } from "@testing-library/react";
import { trait } from "../../test-utils/pedigreeFixtures.js";
import TargetsSummary from "./TargetsSummary.jsx";

const target = (over = {}) => ({ weight: 0, desiredOptionId: null, cutMin: null, cutMax: null, cutOptionId: null, cutBool: null, ...over });
const options = [{ id: 1, label: "Round", position: 1 }, { id: 2, label: "Long", position: 2 }];

describe("TargetsSummary", () => {
  it("writes the names that need input with no space before the full stop", () => {
    const blight = trait({ id: 1, name: "Blight tolerance", type: "boolean", unit: null, direction: null, target: target({ weight: 3 }) });
    const shape = trait({ id: 2, name: "Fruit shape", type: "category", unit: null, direction: null, options, target: target({ weight: 2 }) });
    render(<TargetsSummary traits={[blight, shape]} onOpen={jest.fn()} />);
    const names = screen.getByRole("button", { name: "Fruit shape" });
    const alert = names.closest(".MuiAlert-message");
    expect(alert.textContent.replace(/\s+/g, " ").trim()).toBe("2 traits need your input to take part: Blight tolerance, Fruit shape.");
  });
});
