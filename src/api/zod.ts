/**
 * The single Zod instance used for every API schema, extended with `.openapi()` metadata support.
 * Import `z` from here (not from 'zod') so the extension is always applied before schemas are built.
 */
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

extendZodWithOpenApi(z);

export { z };
