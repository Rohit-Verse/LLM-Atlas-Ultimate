declare module "fast-formula-parser" {
  interface Place {
    sheet: string;
    row: number;
    col: number;
  }
  export default class FormulaParser {
    constructor(config: {
      onCell?: (ref: Place) => unknown;
      onRange?: (ref: { sheet: string; from: { row: number; col: number }; to: { row: number; col: number } }) => unknown[][];
    });
    parse(formula: string, position: Place): unknown;
  }
}
