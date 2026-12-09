module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    plugins: [
      // Monorepo: resolve @printelyx/core from the workspace root.
      [
        'module-resolver',
        {
          alias: {
            '@printelyx/core': '../../packages/core/src',
          },
        },
      ],
    ],
  };
};
