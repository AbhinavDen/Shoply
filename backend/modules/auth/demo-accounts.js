export const demoAccounts = {
  admin: {
    id: '9250df6e-4adf-4ba4-a533-7be6d1b83422',
    email: 'ops@shoply.example.invalid',
    firstName: 'Sandbox',
    lastName: 'Operations',
  },
  customer: {
    id: '68a24d5f-3b4e-4aa3-96da-67ae84fe8ec1',
    email: 'customer@shoply.example.invalid',
    firstName: 'Demo',
    lastName: 'Shopper',
  },
};

export function isDemoAccount(id) {
  return Object.values(demoAccounts).some((account) => account.id === id);
}
