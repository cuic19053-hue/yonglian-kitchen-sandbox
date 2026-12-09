// Each pull represents a full snapshot, including changed or cancelled orders.
// Steps belong to the presenting tab so parallel demos cannot advance one another.
export function simulatedOrders(step) {
  const phase = step % 6;
  const orders = [
    { id: "YL-101", customer: "一校", quantity: 580 },
    { id: "YL-102", customer: "二校", quantity: 420 },
  ];
  if (phase >= 1)
    orders.push({ id: "YL-103", customer: "三校", quantity: 300 });
  if (phase >= 2) orders[1].quantity = 480;
  if (phase >= 3)
    orders.push({
      id: "YL-104",
      customer: "四校",
      quantity: 140,
      status: phase >= 4 ? "已取消" : "正常",
    });
  if (phase === 5) orders[1].quantity = 420;
  return { simulated: true, step, orders };
}
