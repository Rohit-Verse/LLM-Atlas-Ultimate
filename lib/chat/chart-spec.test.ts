import { describe, expect, it } from "vitest";
import { chartNumber, parseChart } from "./chart-spec";

const read = (o: unknown) => parseChart(JSON.stringify(o));

describe("parseChart", () => {
  it("reads the shape Atlas asks for", () => {
    expect(read({ type: "bar", title: "Sales", unit: "$", data: [{ label: "Jan", Sales: 10, Costs: "4" }, { label: "Feb", Sales: 12, Costs: "5" }] })).toEqual({
      type: "bar",
      title: "Sales",
      unit: "$",
      x: "label",
      series: ["Sales", "Costs"],
      rows: [
        { label: "Jan", Sales: 10, Costs: 4 },
        { label: "Feb", Sales: 12, Costs: 5 },
      ],
    });
  });

  it("reads the shape Chart.js takes, and labels beside series", () => {
    const chartJs = read({ type: "line", data: { labels: ["2024", "2025"], datasets: [{ label: "Users", data: [3, 8] }] } });
    expect(chartJs).toMatchObject({ type: "line", x: "label", series: ["Users"], rows: [{ label: "2024", Users: 3 }, { label: "2025", Users: 8 }] });
    const apex = read({ type: "area", categories: ["A", "B"], series: [{ name: "One", data: [1, 2] }, { name: "Two", data: [3, 4] }] });
    expect(apex).toMatchObject({ type: "line", series: ["One", "Two"], rows: [{ One: 1, Two: 3 }, { One: 2, Two: 4 }] });
  });

  it("draws shares as bars", () => {
    expect(read({ type: "doughnut", data: { labels: ["A"], datasets: [{ data: [40] }] } })).toMatchObject({ type: "bar", series: ["Value"] });
  });

  it("puts two measures against each other for a scatter", () => {
    const s = read({ type: "scatter", x: "Price", y: "Score", data: [{ name: "Kimi", Price: 0.9, Score: 57 }, { name: "GLM", Price: 0.4, Score: 41 }] });
    expect(s).toMatchObject({ type: "scatter", x: "Price", series: ["Score"], rows: [{ name: "Kimi", Price: 0.9, Score: 57 }, { name: "GLM" }] });
  });

  it("leaves out a column that is not a measure, and keeps gaps", () => {
    const s = read({ type: "line", data: [{ year: 2024, users: 3, note: "launch" }, { year: 2025, users: null, note: "" }, { year: 2026, users: 9 }] });
    expect(s).toMatchObject({ x: "year", series: ["users"] });
    expect(s!.rows.map((r) => r.users)).toEqual([3, null, 9]);
    expect(s!.rows[0].year).toBe("2024");
  });

  it("gives up on what is not a chart", () => {
    for (const t of ["", "{", "[1,2]", '{"type":"sankey","data":[{"a":1}]}', '{"type":"bar","data":[]}', '{"type":"bar","data":[{"a":"x","b":"y"}]}']) {
      expect(parseChart(t), t).toBeNull();
    }
  });
});

describe("chartNumber", () => {
  it("puts the unit where it is read", () => {
    expect(chartNumber(1234.5, "$")).toBe("$1,234.5");
    expect(chartNumber(-3, "$")).toBe("-$3");
    expect(chartNumber(12.345, "%")).toBe("12.3%");
    expect(chartNumber(7, "ms")).toBe("7 ms");
    expect(chartNumber(1_500_000, "ms", true)).toBe("1.5M");
    expect(chartNumber(0.256)).toBe("0.26");
  });
});
