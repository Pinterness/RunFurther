export function logoutAccount(storage = localStorage, dispatch = event => window.dispatchEvent(event)) {
  storage.removeItem('rf_token');
  storage.removeItem('rf_user');
  dispatch(new Event('rf-auth'));
}
