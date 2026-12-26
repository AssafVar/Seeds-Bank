namespace SeedsBank.Server.DTOs;

// PUT api/users/ai-consent. The account is always the caller's (JWT claim); there is no user id here.
public class AiConsentRequest
{
    // true = agree, false = withdraw. Required: a missing or misspelled field is a 400, never a silent withdraw.
    [System.ComponentModel.DataAnnotations.Required]
    public bool? Agreed { get; set; }

    // The notice version the user saw (the status endpoint's requiredVersion). Must equal the server's current
    // required version when agreeing; ignored when withdrawing.
    public int Version { get; set; }
}
