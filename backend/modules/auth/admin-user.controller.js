import * as service from './admin-user.service.js';
import { validateAdminUser as validate } from './admin-user.validation.js';

export async function list(req, res) { res.json(await service.listUsers(validate('filters', req.query))); }
export async function read(req, res) { res.json(await service.getUser(validate('id', req.params.userId))); }
export async function update(req, res) { res.json(await service.updateProfile(validate('id', req.params.userId), req.auth, validate('profile', req.body))); }
export async function role(req, res) { res.json(await service.changeRole(validate('id', req.params.userId), req.auth, validate('role', req.body))); }
export async function revoke(req, res) {
  validate('empty', req.body);
  await service.revokeSessions(validate('id', req.params.userId), req.auth);
  res.sendStatus(204);
}
export async function remove(req, res) {
  await service.deleteUser(validate('id', req.params.userId), req.auth, validate('deletion', req.body));
  res.sendStatus(204);
}
