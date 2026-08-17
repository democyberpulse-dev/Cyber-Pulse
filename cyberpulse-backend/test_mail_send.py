"""One-off manual check that RESEND_API_KEY in .env actually delivers mail
through the Resend API.
"""
import sys
import logging

from app.config import settings
from app import emailer


def main() -> None:
    to_email = sys.argv[1] if len(sys.argv) > 1 else "democyberpulse@gmail.com"

    if not settings.resend_api_key:
        print(
            "FAIL: RESEND_API_KEY is empty in .env. "
            "Please add your Resend API key."
        )
        sys.exit(1)

    print(
        f"Sending a test verification email via Resend "
        f"(from={settings.resend_from_email}) to {to_email} ..."
    )

    class _Catch(logging.Handler):
        def __init__(self):
            super().__init__()
            self.failed = False

        def emit(self, record):
            if record.levelno >= logging.ERROR:
                self.failed = True
                print("---- emailer error log ----")
                print(self.format(record))
                print("----------------------------")

    catcher = _Catch()

    logger = logging.getLogger("cyberpulse.email")
    logger.addHandler(catcher)
    logger.setLevel(logging.DEBUG)

    emailer.send_verification_email(
        to_email,
        "Test User",
        "test-token-123",
    )

    if catcher.failed:
        print("FAIL: emailer logged an error while sending.")
        sys.exit(1)

    print("PASS: Resend accepted the message.")
    print(
        f"Check {to_email}'s inbox (and spam folder) "
        "to confirm delivery."
    )


if __name__ == "__main__":
    main()