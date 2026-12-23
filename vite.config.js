// build the 401 page as a standalone bundle for sharing (dev is unaffected)
export default { base: './', build: { outDir: 'dist-401', copyPublicDir: false, rollupOptions: { input: '404-etched.html' } } };
