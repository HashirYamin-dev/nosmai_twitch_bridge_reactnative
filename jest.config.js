module.exports = {
  preset: 'react-native',
  roots: [
    '<rootDir>/__tests__',
    '<rootDir>/packages/react-native-nosmai-webrtc-bridge/__tests__',
    '<rootDir>/packages/react-native-nosmai-twitch-bridge/__tests__',
  ],
  testMatch: ['**/*.test.ts', '**/*.test.tsx'],
};
