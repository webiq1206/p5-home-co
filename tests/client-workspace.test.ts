import assert from "node:assert/strict";
import test from "node:test";
import {
  paymentLink,
  paymentRows,
  confirmed,
  digest,
  displayDate,
} from "../app/lib/portal/policy.ts";

test("Contract numbers require signed review and consistent billing", () => {
  assert.equal(confirmed(0, 7000, 500, true), false);
  assert.equal(confirmed(5000, 200, 5250, true), false);
  assert.equal(confirmed(5000, 200, 5200, false), false);
  assert.equal(confirmed(5000, -100, 4900, true), true);
  assert.notEqual(digest("a", 400), digest("b", 400));
  assert.notEqual(digest("a", 400), digest("a", 399));
});
test("QuickBooks payment destinations stay on approved hosts", () => {
  for (const url of [
    "http://connect.intuit.com/foo",
    "https://intuit.com.example.org/pay",
    "https://connect.intuit.com@sample.com/x",
    "//connect.intuit.com/path",
    "https://connect.intuit.com:9443/pay",
    "javascript:alert(1)",
    undefined,
  ])
    assert.equal(paymentLink(url), null);
  const good =
    "https://connect.intuit.com/portal/app/CommerceNetwork/view/scs-v1-test";
  assert.equal(paymentLink(good), good);
});
test("Do not show a family payment in full or a credit as a receipt", () => {
  const line = (id: string, amount: number, kind = "Invoice") => ({
    Amount: amount,
    LinkedTxn: [{ TxnId: id, TxnType: kind }],
  });
  assert.deepEqual(
    paymentRows(
      [
        line("1", 120),
        line("2", 100),
        line("1", -1),
        line("1", 15, "CreditMemo"),
        {
          Amount: 40,
          LinkedTxn: [...line("1", 10).LinkedTxn, ...line("2", 30).LinkedTxn],
        },
      ],
      new Set(["1"]),
    ),
    [{ invoice: "1", amount: 120 }],
  );
  assert.equal(displayDate("2026-12-01"), "Dec 1, 2026");
});
