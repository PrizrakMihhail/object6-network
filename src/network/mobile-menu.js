(() => {
  const toggle = document.getElementById('mobileMenuToggle');
  const navigation = document.getElementById('networkNavigation');
  const header = toggle.closest('.topbar');
  const themeSwitch = header.querySelector('.theme-switch');
  const mailActions = header.querySelector('.mail-actions');
  const mobile = matchMedia('(max-width: 800px)');

  function setOpen(open) {
    toggle.setAttribute('aria-expanded', String(open));
    navigation.classList.toggle('mobile-menu-open', open);
  }

  function closeMenu(restoreFocus = false) {
    if (toggle.getAttribute('aria-expanded') !== 'true') return;
    setOpen(false);
    if (restoreFocus) toggle.focus();
  }

  function updateLayout() {
    closeMenu();
    if (mobile.matches) navigation.append(themeSwitch);
    else header.insertBefore(themeSwitch, mailActions);
  }

  toggle.addEventListener('click', () => {
    const opening = toggle.getAttribute('aria-expanded') !== 'true';
    setOpen(opening);
    if (opening) navigation.querySelector('.nav-item').focus();
  });
  navigation.addEventListener('click', event => {
    if (event.target.closest('.nav-item')) closeMenu(navigation.contains(document.activeElement));
  });
  document.addEventListener('click', event => {
    if (!navigation.contains(event.target) && !toggle.contains(event.target)) closeMenu();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeMenu(true);
  });
  mobile.addEventListener('change', updateLayout);
  updateLayout();
})();
