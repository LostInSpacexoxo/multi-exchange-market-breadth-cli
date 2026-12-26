type Row = Record<string, unknown>;
function cell(value: unknown) {
  if (value == null) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
export function csvCell(value: unknown) {
  let text = cell(value);
  if (
    typeof value !== "number" &&
    /^[\s\p{Cf}\p{Cc}]*[=+@\-＝＋－＠\t\r\n]/u.test(text)
  )
    text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
export function csv(rows: Row[]) {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return [columns, ...rows.map((row) => columns.map((c) => row[c]))]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
}
export function table(rows: Row[]) {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const lines = [
    columns,
    ...rows.map((row) =>
      columns.map((c) => {
        const v = row[c];
        return typeof v === "number" ? String(+v.toFixed(4)) : cell(v) || "—";
      }),
    ),
  ];
  const widths = columns.map((_, i) =>
    Math.max(...lines.map((row) => row[i].length)),
  );
  return lines
    .map((row) =>
      row
        .map((v, i) => v.padEnd(widths[i]))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
