package com.finsight.copilot;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.finsight.identity.service.UserService;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.Authentication;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.function.Consumer;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class CopilotStreamTest {
    private final CopilotAgent agent = mock(CopilotAgent.class);
    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    private final CopilotController api = new CopilotController(mock(UserService.class), null, agent, json);
    private final MockHttpServletResponse response = new MockHttpServletResponse();
    private final CopilotAgent.Request request = new CopilotAgent.Request("Question", true, null, false, null, null);

    @Test void sendsOnlyStagesAndCompletedAnswer() throws Exception {
        when(agent.answer(isNull(), eq(request), any())).thenAnswer(call -> {
            Consumer<String> stage = call.getArgument(2);
            stage.accept("provider");
            assertTrue(response.isCommitted());
            stage.accept("records");
            return new CopilotAgent.Answer("₹42\nVerified", List.of());
        });
        api.stream(request, mock(Authentication.class), response);
        var lines = response.getContentAsString().lines().toList();
        assertEquals(3, lines.size());
        assertEquals("records", json.readTree(lines.get(1)).path("stage").asText());
        assertEquals("₹42\nVerified", json.readTree(lines.get(2)).at("/data/answer").asText());
    }

    @Test void preservesStatusBeforeFirstEvent() {
        when(agent.answer(isNull(), eq(request), any())).thenThrow(new ResponseStatusException(
                org.springframework.http.HttpStatus.TOO_MANY_REQUESTS));
        assertThrows(ResponseStatusException.class, () -> api.stream(request, mock(Authentication.class), response));
        assertFalse(response.isCommitted());
    }
}
