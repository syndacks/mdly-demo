function getAuthToken(options = {}) {
  const interactive = options.interactive !== false;
  return new Promise((resolve) => {
    if (!chrome?.identity?.getAuthToken) {
      resolve({ token: null, error: 'chrome.identity unavailable' });
      return;
    }
    chrome.identity.getAuthToken({ interactive }, (token) => {
      if (chrome.runtime.lastError) {
        resolve({ token: null, error: chrome.runtime.lastError.message });
        return;
      }
      resolve({ token });
    });
  });
}

function removeCachedAuthToken(token) {
  return new Promise((resolve) => {
    if (!token || !chrome?.identity?.removeCachedAuthToken) {
      resolve();
      return;
    }
    chrome.identity.removeCachedAuthToken({ token }, () => resolve());
  });
}
