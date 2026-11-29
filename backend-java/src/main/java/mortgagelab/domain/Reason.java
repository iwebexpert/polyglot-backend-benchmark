package mortgagelab.domain;

/** Why a program is unavailable for an application. */
public record Reason(ReasonCode code, String message) {}
