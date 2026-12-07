/**
 * Zod with `.openapi()` support. Import `z` from here, not from 'zod'.
 */
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

extendZodWithOpenApi(z);

export { z };
