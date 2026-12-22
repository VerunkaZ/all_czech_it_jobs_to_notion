import { describe, expect, it, vi } from 'vitest';
import { readPageFollowingOneRedirect } from '../src/page-redirect.js';

describe('readPageFollowingOneRedirect', () => {
    it('follows one redirect to a career-site page', async () => {
        const readPage = vi
            .fn()
            .mockResolvedValueOnce({ status: 302, location: 'https://careers.example.com/job/123' })
            .mockResolvedValueOnce({ status: 200, html: '<h1>Data Engineer</h1>' });

        const result = await readPageFollowingOneRedirect(
            new URL('https://jobs.example.com/view/123'),
            readPage,
        );

        expect(readPage).toHaveBeenCalledTimes(2);
        expect(result.redirected).toBe(true);
        expect(result.url.href).toBe('https://careers.example.com/job/123');
        expect(result.page.html).toContain('Data Engineer');
        expect(result.secondRedirect).toBe(false);
    });

    it('does not follow a second redirect', async () => {
        const readPage = vi
            .fn()
            .mockResolvedValueOnce({ status: 301, location: '/career' })
            .mockResolvedValueOnce({ status: 302, location: 'https://another.example.com/job' });

        const result = await readPageFollowingOneRedirect(
            new URL('https://jobs.example.com/view/123'),
            readPage,
        );

        expect(readPage).toHaveBeenCalledTimes(2);
        expect(result.secondRedirect).toBe(true);
        expect(result.url.href).toBe('https://jobs.example.com/career');
    });
});
