import { describe, it, expect } from "@jest/globals";
import { renderFormula, splitMath } from "../components/math-core";
describe("cross-platform MathML rendering", () => {
  for (const formula of [
    "x^2_1",
    "\\frac{f(x+h)-f(x)}{h}",
    "\\sqrt{x}",
    "\\lim_{h\\to0}\\frac{f(x+h)-f(x)}{h}",
    "\\sum_{i=1}^n i",
    "\\int_0^1 x^2\\,dx",
  ])
    it(`renders ${formula}`, () => {
      expect(renderFormula(formula, true)).toContain("<math");
    });
  it("falls back on incomplete or dangerous input", () => {
    expect(renderFormula("\\frac{")).toBeNull();
    expect(renderFormula("\\htmlClass{evil}{x}")).toBeNull();
  });
  it("distinguishes inline math and display math while retaining prose", () => {
    expect(
      splitMath("Slope $f\u0027(x)$ then $$x^2$$.").map((x) => [
        x.math,
        x.display,
      ]),
    ).toEqual([
      [false, false],
      [true, false],
      [false, false],
      [true, true],
      [false, false],
    ]);
  });
});
