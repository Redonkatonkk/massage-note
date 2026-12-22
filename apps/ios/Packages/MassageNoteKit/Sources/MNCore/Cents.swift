/// Money is always an integer number of US cents: `12345` is `$123.45`.
/// Never store or compute money as `Double`, `Float` or `Decimal` (tech spec 1).
public typealias Cents = Int
