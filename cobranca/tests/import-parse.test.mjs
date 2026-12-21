import { test } from "node:test";
import assert from "node:assert/strict";
import { guessMapping, parseAmount, parseDate, parseStatus, normalizePhone, buildRows } from "../src/lib/import-parse.js";

test("parseAmount", () => {
  assert.equal(parseAmount("R$ 1.234,56"), 1234.56);
  assert.equal(parseAmount("1234.5"), 1234.5);
  assert.equal(parseAmount("1,234.56"), 1234.56);
  assert.equal(parseAmount("99,9"), 99.9);
  assert.equal(parseAmount(150), 150);
  assert.equal(parseAmount("1.234.567"), 1234567);
  assert.equal(parseAmount("abc"), null);
  assert.equal(parseAmount(""), null);
});

test("parseDate", () => {
  assert.equal(parseDate("05/01/2027"), "2027-01-05");
  assert.equal(parseDate("5-1-27"), "2027-01-05");
  assert.equal(parseDate("2027-01-05"), "2027-01-05");
  assert.equal(parseDate(new Date(Date.UTC(2027, 0, 5))), "2027-01-05");
  assert.equal(parseDate(46392), "2027-01-05"); // serial do Excel
  assert.equal(parseDate("31/02/2027"), null);
  assert.equal(parseDate("amanhã"), null);
});

test("normalizePhone igual ao banco", () => {
  assert.equal(normalizePhone("(11) 98888-0001"), "5511988880001");
  assert.equal(normalizePhone("+55 11 98888-0001"), "5511988880001");
  assert.equal(normalizePhone("011 3333-4444"), "551133334444");
  assert.equal(normalizePhone(11988880001), "5511988880001");
  assert.equal(normalizePhone("123"), null);
});

test("parseStatus", () => {
  assert.equal(parseStatus("Pago"), "paid");
  assert.equal(parseStatus("EM ABERTO"), "open");
  assert.equal(parseStatus(""), null);
  assert.equal(parseStatus("xpto"), "invalid:xpto");
});

test("guessMapping reconhece cabeçalhos em português", () => {
  const m = guessMapping(["Cliente", "CPF/CNPJ", "Celular", "Valor (R$)", "Data de Vencimento", "Nº", "Situação"]);
  assert.deepEqual(m, { name: 0, document: 1, phone: 2, amount: 3, due_date: 4, external_ref: 5, status: 6 });
});

test("buildRows separa linhas válidas e problemas", () => {
  const mapping = { name: 0, phone: 1, amount: 2, due_date: 3 };
  const { rows, problems } = buildRows([
    ["Ana", "11988880001", "R$ 10,00", "10/01/2027"],
    ["", "", "", ""],
    ["Beto", "", "", ""],
    ["Caio", "123", "5", "10/01/2027"],
    ["Duda", "11977770000", "x", "10/01/2027"],
  ], mapping);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].amount, "10.00");
  assert.equal(rows[0].due_date, "2027-01-10");
  assert.equal(rows[1].name, "Beto");
  assert.deepEqual(problems.map((p) => [p.row, p.blocking]), [[4, false], [5, true], [6, true]]);
});
