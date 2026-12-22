import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
export default [
    { ignores: ['dist/**', '.checks/**', 'storage/**'] },
    ...tseslint.configs.recommended,
    {
        files: ['src/**/*.ts', 'test/**/*.ts'],
        rules: {
            '@typescript-eslint/no-explicit-any': 'warn',
            '@typescript-eslint/no-unused-vars': 'warn',
        },
    },
    prettier,
];
