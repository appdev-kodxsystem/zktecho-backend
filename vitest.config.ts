import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 20000,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost:5432/zkteco_attendance_test',
      JWT_SECRET: 'test-secret-test-secret-test-secret-123456',
      RATE_LIMIT: 'off',
      BCRYPT_COST: '4',
      DEVICE_SYNC_MINUTES: '0',
      APP_TIMEZONE: 'Asia/Karachi',
      NODE_ENV: 'test',
    },
  },
})
