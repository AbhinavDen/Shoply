import { httpError } from '../../shared/errors.js';
import * as repository from './admin-user.repository.js';
import { getAddressBook } from '../addresses/address.service.js';
import { getUserOrderOverview } from '../orders/admin-order.service.js';
import { hasUserPaymentProfile } from '../payments/payment.service.js';

export const listUsers = repository.listUsers;
export async function getUser(id) {
  const user = await repository.readUser(id);
  if (!user) throw httpError(404, 'User not found.');
  const [addressBook, orderOverview, hasPaymentProfile] = await Promise.all([
    getAddressBook(id), getUserOrderOverview(id), hasUserPaymentProfile(id),
  ]);
  return { user: { ...user, addresses: addressBook.items, ...orderOverview, hasPaymentProfile } };
}

async function protectAdmin(client, user, actor) {
  if (user.id === actor.user.id) throw httpError(409, 'You cannot delete your own account or change your own role.');
  if (user.role === 'admin') {
    const { rows: [result] } = await client.query("SELECT count(*)::int AS count FROM users WHERE role = 'admin'");
    if (result.count <= 1) throw httpError(409, 'The store must retain at least one admin.');
  }
}

export async function updateProfile(id, actor, input) {
  await repository.mutateUser(id, actor, async (client) => {
    await client.query('UPDATE users SET first_name = $2, last_name = $3, phone_number = $4, updated_at = now() WHERE id = $1',
      [id, input.firstName, input.lastName, input.phoneNumber]);
  });
  return getUser(id);
}

export async function changeRole(id, actor, input) {
  await repository.mutateUser(id, actor, async (client, user) => {
    await protectAdmin(client, user, actor);
    if (user.role !== input.expectedRole) throw httpError(409, 'The role has changed. Reload the user before trying again.');
    if (user.role === input.role) return;
    await client.query('UPDATE users SET role = $2, updated_at = now() WHERE id = $1', [id, input.role]);
    await client.query('DELETE FROM sessions WHERE user_id = $1', [id]);
  });
  return getUser(id);
}

export async function revokeSessions(id, actor) {
  await repository.mutateUser(id, actor, (client, user) => {
    if (user.id === actor.user.id) throw httpError(409, 'Use account security to sign yourself out.');
    return client.query('DELETE FROM sessions WHERE user_id = $1', [id]);
  });
}

export async function deleteUser(id, actor, input) {
  await repository.mutateUser(id, actor, async (client, user) => {
    await protectAdmin(client, user, actor);
    if (input.confirmEmail !== user.email) throw httpError(400, 'Enter the exact account email to confirm deletion.');
    const orders = await getUserOrderOverview(id, client);
    const hasPaymentProfile = await hasUserPaymentProfile(id, client);
    if (orders.orderCount || orders.hasShipmentHistory || hasPaymentProfile) throw httpError(409, 'This account has orders, shipment history or a payment profile. It cannot be deleted; you can revoke its current sessions.');
    await client.query('DELETE FROM users WHERE id = $1', [id]);
  });
}
