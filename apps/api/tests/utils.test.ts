import { describe, expect, it } from "vitest";
import {
  MAX_POSTGRES_BIGINT,
  parseBigIntInput,
  serializeBigInt,
} from "../src/utils/bigint.js";
import {
  buildPaginationMeta,
  parsePagination,
} from "../src/utils/pagination.js";

describe("BigInt serialization helpers", () => {
  it("parses sizes greater than 2 GB from numbers and numeric strings", () => {
    const fiveGb = 5n * 1024n * 1024n * 1024n;
    expect(parseBigIntInput(5_368_709_120, "size")).toBe(fiveGb);
    expect(parseBigIntInput("5368709120", "size")).toBe(fiveGb);
    expect(parseBigIntInput(MAX_POSTGRES_BIGINT, "size")).toBe(
      MAX_POSTGRES_BIGINT,
    );
  });

  it("serializes BigInt as decimal strings for JSON responses", () => {
    expect(serializeBigInt(5_368_709_120n)).toBe("5368709120");
    expect(serializeBigInt(null)).toBeNull();
    expect(serializeBigInt(undefined)).toBeNull();
  });

  it("rejects invalid sizes", () => {
    expect(() => parseBigIntInput(-1, "size")).toThrow();
    expect(() => parseBigIntInput(1.5, "size")).toThrow();
    expect(() => parseBigIntInput("12.5", "size")).toThrow();
    expect(() => parseBigIntInput("abc", "size")).toThrow();
    expect(() => parseBigIntInput(Number.MAX_SAFE_INTEGER + 1, "size")).toThrow();
    expect(() => parseBigIntInput("9223372036854775808", "size")).toThrow();
  });
});

describe("pagination helpers", () => {
  it("applies defaults and computes skip/take", () => {
    expect(parsePagination({})).toEqual({
      page: 1,
      limit: 20,
      skip: 0,
      take: 20,
    });
    expect(parsePagination({ page: "3", limit: "10" })).toEqual({
      page: 3,
      limit: 10,
      skip: 20,
      take: 10,
    });
  });

  it("rejects invalid pagination values", () => {
    expect(() => parsePagination({ page: "0" })).toThrow();
    expect(() => parsePagination({ limit: "101" })).toThrow();
    expect(() => parsePagination({ page: "abc" })).toThrow();
  });

  it("builds pagination metadata", () => {
    expect(buildPaginationMeta(45, 2, 20)).toEqual({
      page: 2,
      limit: 20,
      total: 45,
      total_pages: 3,
    });
    expect(buildPaginationMeta(0, 1, 20)).toEqual({
      page: 1,
      limit: 20,
      total: 0,
      total_pages: 0,
    });
  });
});
