// R35: environments where a payment moves real money. Geidea staging is connected to CYBS / MPGS production.
// Pure (no server imports), so browser components can use it too.
export const isLiveMoney = (env) => env === 'production' || env === 'staging';
