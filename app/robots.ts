import { MetadataRoute } from 'next';
import { CLIENT_BASE_URL } from '@/utils/constants';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: [
          'GoogleOther',
          'meta-webindexer',
          'meta-externalagent',
          'GPTBot',
          'ChatGPT-User',
          'ClaudeBot',
          'Claude-Web',
          'anthropic-ai',
          'Bytespider',
          'Amazonbot',
          'CCBot',
          'PerplexityBot',
          'Applebot-Extended',
          'FacebookBot',
          'facebookexternalhit',
        ],
        disallow: '/',
      },
      {
        userAgent: '*',
        allow: '/',
        disallow: [
          '/api/',
          '/auth/',
          '/stats/',
          '/my-movies/',
          '/my-shows/',
          '/my-games/',
          '/person/',
          '/movie/',
          '/show/',
          '/game/',
          '/collection/',
          '/search',
          '/monitoring',
          '/_vercel/',
        ],
      },
    ],
    sitemap: `${CLIENT_BASE_URL}/sitemap.xml`,
  };
}
