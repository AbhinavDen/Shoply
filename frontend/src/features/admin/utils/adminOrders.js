export const orderStatuses = {
  pending_payment: 'Awaiting payment', paid: 'Paid', confirmed: 'Confirmed', shipped: 'Shipped',
  delivered: 'Delivered', cancelled: 'Cancelled', expired: 'Expired',
};

export const paymentStatuses = {
  not_recorded: 'Not recorded', processing: 'Processing', succeeded: 'Succeeded', declined: 'Declined',
  unknown: 'Needs confirmation', refund_required: 'Refund review needed', refunded: 'Refund submitted', voided: 'Voided',
};

const dateFormatter = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' });
export function orderDate(value) {
  return dateFormatter.format(new Date(value));
}
export function orderReference(id) {
  return `#${id.slice(0, 8).toUpperCase()}`;
}
export function customerName(customer) {
  return [customer.firstName, customer.lastName].filter(Boolean).join(' ') || 'Customer';
}
