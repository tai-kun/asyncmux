import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..", "..");

const TEMPLATE_WEBSITE_DIR = "website";

/**
 * @type {string[]}
 */
const TEMPLATE_PACKAGE_DIRS = [];

export { ROOT, TEMPLATE_WEBSITE_DIR, TEMPLATE_PACKAGE_DIRS };
