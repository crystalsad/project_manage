document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('[data-nav-accordion]').forEach(accordion => {
    const parentLink = accordion.querySelector('[data-nav-parent-link]');
    const toggleButton = accordion.querySelector('[data-nav-toggle]');
    const setExpanded = (expanded) => {
      accordion.classList.toggle('expanded', expanded);
      if (toggleButton) {
        toggleButton.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      }
    };

    if (toggleButton) {
      toggleButton.addEventListener('click', () => {
        setExpanded(!accordion.classList.contains('expanded'));
      });
    }

    if (parentLink) {
      parentLink.addEventListener('click', (event) => {
        if (window.innerWidth <= 992) return;
        if (accordion.classList.contains('expanded')) return;
        event.preventDefault();
        setExpanded(true);
      });
    }
  });
});