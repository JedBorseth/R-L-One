/**
 * What is wrong with a tax code somebody chose, on a delivery address or an invoice's line, as
 * SQL: `problem` is what `tax_code_problem` says of `code` where the goods go. Whether the code
 * fits the province is not asked, as it was chosen for the place. But that the code is retired
 * still has to be said, and `tax_code_problem` leaves it out when the code doesn't fit either.
 */
export const chosenTaxCodeProblem = (code: string, problem: string) => `
  CASE WHEN ${problem} IN ('no_code', 'no_rate') THEN ${problem}
       WHEN EXISTS (SELECT 1 FROM reference_codes chosen
                    WHERE chosen.kind = 'tax_code' AND chosen.code = ${code}
                      AND NOT chosen.active) THEN 'retired' END`;
