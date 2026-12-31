/**
 * Domain `boardName` as SQL: the grade with its flute, once. Most grades already end in it
 * ("ECT 32 C"); one that doesn't gets it added. Empty with neither.
 */
export const boardNameSql = (grade: string, flute: string) => `(
  CASE WHEN coalesce(btrim(${flute}), '') = ''
            OR upper(btrim(${flute})) = ANY (string_to_array(upper(btrim(${grade})), ' '))
       THEN coalesce(btrim(${grade}), '')
       ELSE btrim(concat_ws(' ', btrim(${grade}), btrim(${flute}))) END)`;
