export function shipmentSummary(order, includeActor = false) {
  if (!order.shipped_at) return null;
  return {
    carrier: order.shipping_carrier, trackingNumber: order.tracking_number,
    shippedAt: order.shipped_at,
    ...(includeActor && { shippedBy: order.shipped_by, version: order.shipment_version }),
  };
}
